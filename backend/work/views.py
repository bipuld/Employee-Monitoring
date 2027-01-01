from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Count, OuterRef, Prefetch, Q, Subquery
from django.db.models.functions import Coalesce, TruncDate
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_date
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from core import departments
from core.cache import remembered
from core.models import Department, User
from core.notify import notify
from core.views import IsManager, IsMember, IsOwner

from . import files, services
from .models import Comment, Step, Task, TaskFile
from .serializers import CommentSerializer, NewTaskSerializer, PassSerializer, ReviewSerializer, StepSerializer, TaskDetailSerializer, TaskSerializer

S = Task.Status
CACHE_SECONDS = 20  # any change to a task or a person clears it earlier


class Pages(PageNumberPagination):
    page_size, page_size_query_param, max_page_size = 100, "size", 300


def counted(rows):
    """Annotate counts for lists. Aggregation drops the default ordering, so set it again."""
    def number(found, by):
        """Count in a subquery, because multiple joins would inflate the numbers."""
        return Coalesce(Subquery(found.order_by().values(by).annotate(n=Count("pk")).values("n")), 0)

    top = Coalesce(OuterRef("part_of"), OuterRef("pk"))  # a group shares its comments and files
    steps, parts = Step.objects.filter(task=OuterRef("pk")), Task.objects.filter(part_of=OuterRef("pk"), removed=False)
    return rows.select_related("assignee", "created_by", "company", "part_of").annotate(
        steps_all=number(steps, "task"), steps_done=number(steps.filter(done=True), "task"),
        comments_all=number(Comment.objects.filter(task=top), "task"), files_all=number(TaskFile.objects.filter(task=top), "task"),
        parts_all=number(parts, "part_of"), parts_done=number(parts.filter(status=S.DONE), "part_of"),
    ).order_by(*Task._meta.ordering)


def mine(user):
    """Open work of a user: assigned, waiting at their desk, or created without an assignee."""
    return Q(assignee=user) | Q(assignee=None, desk=user.role) | Q(assignee=None, desk="", created_by=user, group=False, part_of=None)


@extend_schema(tags=["tasks"])
class TaskViewSet(viewsets.ModelViewSet):
    """Task API, limited to tasks the user can see."""

    queryset = Task.objects.none()
    permission_classes, pagination_class, http_method_names = [IsMember], Pages, ["get", "post", "patch", "delete"]
    throttle_scope = None  # only uploads have one

    def get_serializer_class(self):
        return {"create": NewTaskSerializer, "list": TaskSerializer}.get(self.action, TaskDetailSerializer)

    def get_queryset(self):
        user = self.request.user
        if not getattr(user, "company_id", None):
            return Task.objects.none()
        rows = counted(Task.objects.seen_by(user))
        if self.action == "list":
            return self.narrow(rows, user)
        without_data = TaskFile.objects.defer("data").select_related("by")
        return rows.prefetch_related(
            "steps", "comments__author", "part_of__comments__author", "events__actor", "parts__assignee", "parts__steps",
            Prefetch("files", without_data), Prefetch("part_of__files", without_data),
        )

    def narrow(self, rows, user):
        ask = self.request.query_params
        company, today = user.company, timezone.localdate()
        if ask.get("view") == "review":  # whatever waits for this user, no matter whose it is
            return rows.filter(pk__in=Task.objects.to_approve(user).values("pk"))
        match ask.get("scope", "mine"):
            case "mine":
                rows = rows.filter(mine(user))
            case "sent":
                rows = rows.filter(created_by=user).exclude(assignee=user).filter(Q(assignee__isnull=False) | ~Q(desk="") | Q(group=True)).filter(part_of=None)
            case "desk":
                rows = rows.filter(desk=ask.get("desk") or user.role)
            case "all":  # a group once, unless one person is asked for
                rows = rows if ask.get("assignee") else rows.filter(part_of=None)
            case _:
                raise ValidationError({"scope": ["mine, sent, desk or all."]})
        match ask.get("view", "open"):
            case "today":  # also what is late, and what was finished today
                start, end = services.start_of(today, company), services.start_of(today + timedelta(days=1), company)
                rows = rows.filter(Q(status__in=Task.UNSETTLED, due_at__lt=end) | Q(status=S.DONE, done_at__gte=start))
            case "week":
                first = parse_date(ask.get("start", "")) if ask.get("start") else services.week_of(today, company)
                if first is None:
                    raise ValidationError({"start": ["A day such as 2027-01-31."]})
                rows = rows.exclude(status=S.CANCELLED).filter(due_at__gte=services.start_of(first, company), due_at__lt=services.start_of(first + timedelta(days=7), company))
            case "anytime":
                rows = rows.filter(status__in=Task.UNSETTLED, due_at=None)
            case "open":
                rows = rows.filter(status__in=Task.UNSETTLED)
            case "late":
                rows = rows.open().filter(due_at__lt=timezone.now())
            case "done":
                rows = rows.filter(status=S.DONE).order_by("-done_at")
            case "all":
                pass
            case _:
                raise ValidationError({"view": ["today, week, anytime, open, late, review, done or all."]})
        if ask.get("status") in S.values:
            rows = rows.filter(status=ask["status"])
        if ask.get("assignee", "").isdecimal():
            rows = rows.filter(assignee=int(ask["assignee"][:18]))
        if q := ask.get("q", "").strip()[:100]:
            rows = rows.filter(Q(title__icontains=q) | Q(notes__icontains=q))
        return rows

    @extend_schema(parameters=[OpenApiParameter(n, str) for n in ("view", "scope", "desk", "start", "status", "assignee", "q")])
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        """Return the task and record when the assignee first opened it."""
        task, me = self.get_object(), request.user
        if task.assignee_id == me.pk and task.created_by_id != me.pk and not task.seen_at and Task.objects.filter(pk=task.pk, seen_at=None).update(seen_at=timezone.now()):
            services.log(task.top, me, "seen")
            services.show(task.top)
            return self.answer(task.pk)
        return Response(self.get_serializer(task).data)

    def answer(self, pk, status=200):
        self.action = "retrieve"
        return Response(TaskDetailSerializer(self.get_queryset().get(pk=pk), context=self.get_serializer_context()).data, status=status)

    def edit(self):
        """Get the task if the user may edit it."""
        task = self.locked()
        if task.part_of_id:
            raise PermissionDenied("This belongs to a group task. Change the group task instead.")
        if not (self.request.user.manages or task.created_by_id == self.request.user.pk):
            raise PermissionDenied("Only the person who made the task, or a manager, can change it.")
        return task

    def locked(self):
        seen = Task.objects.seen_by(self.request.user)
        rows = Task.objects.select_for_update(of=("self",)).select_related("company", "assignee", "created_by")
        # Lock the group first, so members finishing at the same time are serialised.
        group = get_object_or_404(seen, pk=self.kwargs["pk"]).part_of_id
        group = rows.get(pk=group) if group else None
        task = get_object_or_404(rows.filter(pk__in=seen.values("pk")), pk=self.kwargs["pk"])
        if group:
            task.part_of = group
        return task

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        body = self.get_serializer(data=request.data)
        body.is_valid(raise_exception=True)
        task = services.create(request.user, body.validated_data)
        return self.answer(task.pk, 201)

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        me, task = request.user, self.edit()
        body = TaskSerializer(task, data=request.data, partial=True, context=self.get_serializer_context())
        body.is_valid(raise_exception=True)
        services.edit(task, body.validated_data, me)
        return self.answer(task.pk)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        task = self.edit()
        services.delete(task, request.user)
        return Response(status=204)

    @extend_schema(request=inline_serializer("TaskStatus", {"status": serializers.ChoiceField(S.choices)}), responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"], url_path="status")
    @transaction.atomic
    def set_status(self, request, pk=None):
        me, task = request.user, self.locked()
        status = serializers.ChoiceField([s for s in S.choices if s[0] != S.REVIEW]).run_validation(request.data.get("status"))
        may_edit = me.manages or task.created_by_id == me.pk
        if task.group:
            if not may_edit:
                raise PermissionDenied("Only the person who made the task, or a manager, can change it.")
            if status == S.CANCELLED:
                if task.status != S.CANCELLED:
                    services.cancel_group(task, me)
            elif task.status == S.CANCELLED:
                services.reopen_group(task, me)
            else:
                raise ValidationError({"status": ["A group task is done when everyone has finished their part."]})
            return self.answer(task.pk)
        if task.part_of_id:
            if task.assignee_id != me.pk:
                raise PermissionDenied("Everyone finishes their own part.")
            if task.removed or S.CANCELLED in (status, task.status):
                raise ValidationError({"status": ["Only the person who gave this task can cancel it or bring it back."]})
        elif S.CANCELLED in (status, task.status) and not may_edit:
            raise PermissionDenied("Only the person who made the task, or a manager, can cancel it or bring it back.")
        else:
            self.working(task)
        if status in Task.OPEN and task.assignee_id != me.pk and task.status == S.REVIEW:
            raise ValidationError({"status": ["Accept the work, or send it back and say what is missing."]})
        if status in Task.OPEN and task.approval and task.status == S.DONE and not services.may_approve(task, me):
            raise PermissionDenied("This work was accepted. Only the person who gave it, or a manager, can bring it back.")
        if status == S.DONE and task.status == S.REVIEW and services.may_approve(task, me):
            services.accept(task, me)
        else:
            services.change_status(task, status, me)
        return self.answer(task.pk)

    @extend_schema(request=ReviewSerializer, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def review(self, request, pk=None):
        """Accept finished work, or send it back with what is missing."""
        me, task = request.user, self.locked()
        if not services.may_approve(task, me):
            raise PermissionDenied("Only the person who gave this task, or a manager, can approve it.")
        body = ReviewSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        # Work that was accepted by mistake can still be sent back.
        fits = task.status == S.REVIEW or (task.status == S.DONE and task.approval and not body.validated_data["accept"])
        if not fits or (task.part_of_id and task.part_of.status == S.CANCELLED):
            return Response({"code": "moved", "detail": "This task is not waiting for approval any more."}, status=409)
        if body.validated_data["accept"]:
            services.accept(task, me)
        else:
            services.send_back(task, me, body.validated_data["reason"])
        return self.answer(task.pk)

    @extend_schema(parameters=[OpenApiParameter("name", str)], request={"application/octet-stream": bytes}, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"], throttle_scope="media")
    def files(self, request, pk=None):
        """Add a file, sent as the raw request body."""
        self.get_object()  # refuse before reading the upload
        most, length = files.limit(), request.META.get("CONTENT_LENGTH") or "0"
        data = b"" if length.isdecimal() and int(length) > most else request._request.read(most + 1)
        if len(data) > most or (not data and length != "0"):
            return Response({"code": "too_large", "detail": f"A file can have {settings.MAX_TASK_FILE_MB} MB at most."}, status=413)
        if not data:
            raise ValidationError({"detail": "This file is empty."})
        me = request.user
        with transaction.atomic():
            task = self.locked()
            top = task.top
            if task.removed:
                raise PermissionDenied("You were taken off this task.")
            if top.files.count() >= files.MOST:
                raise ValidationError({"detail": f"A task can have {files.MOST} files at most."})
            kind = files.content_type(data)
            file = TaskFile.objects.create(task=top, by=me, name=files.clean_name(request.query_params.get("name", ""), kind), content_type=kind, size=len(data), data=data)
            services.log(top, me, "file", file.name)
            # Files that come with a new task are part of it. Nobody needs a second notification.
            if top.created_by_id != me.pk or timezone.now() - top.created_at > timedelta(minutes=5):
                for user, opens in services.talkers(top, me):
                    notify([user], "task_file", name=me.name, title=top.title, text=file.name, task=opens, person=me.pk)
            services.show_all(top)
        return self.answer(task.pk, 201)

    @extend_schema(responses=OpenApiTypes.OBJECT)
    @action(detail=True, methods=["get", "delete"], url_path=r"files/(?P<file>\d+)")
    @transaction.atomic
    def file(self, request, pk=None, file=None):
        """Get a link that works for two hours, or remove the file."""
        me = request.user
        task = self.get_object() if request.method == "GET" else self.locked()
        row = get_object_or_404(TaskFile.objects.defer("data"), pk=file, task=task.top)
        if request.method == "GET":
            return Response({"path": files.path(row)})
        gave = me.manages or task.top.created_by_id == me.pk
        if not gave and (row.by_id != me.pk or task.status not in Task.UNSETTLED):
            raise PermissionDenied("Only the person who added the file, the maker of the task or a manager can remove it.")
        services.log(task.top, me, "file_off", row.name)
        TaskFile.objects.filter(pk=row.pk).delete()
        services.show_all(task.top)
        return self.answer(task.pk)

    @extend_schema(request=None, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def take(self, request, pk=None):
        """Claim a department task. The first request wins."""
        me, task = request.user, self.locked()
        if not task.desk or (task.desk != me.role and not me.manages):
            raise PermissionDenied("This task is not for your department.")
        if task.assignee_id and task.assignee_id != me.pk:
            return Response({"code": "taken", "detail": f"{task.assignee.name} has it already."}, status=409)
        if task.status not in Task.OPEN:
            raise ValidationError({"detail": "This task is finished."})
        if task.assignee_id is None:
            services.take(task, me)
        return self.answer(task.pk)

    def working(self, task):
        if not services.may_work(task, self.request.user):
            raise PermissionDenied(f"{task.assignee.name} has this task.")

    @extend_schema(request=PassSerializer, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"], url_path="pass")
    @transaction.atomic
    def pass_on(self, request, pk=None):
        """Pass a task on to another department or person, with an optional note."""
        me, task = request.user, self.locked()
        if not services.may_pass(task, me):
            raise PermissionDenied("Only the one who has this task, its maker or a manager can pass it on.")
        body = PassSerializer(data=request.data, context={"request": request, "task": task})
        body.is_valid(raise_exception=True)
        d = body.validated_data
        services.pass_on(task, me, d.get("desk", ""), d.get("assignee"), d["note"].strip())
        # Who passes on a task of someone else may no longer see it.
        return self.answer(task.pk) if self.get_queryset().filter(pk=task.pk).exists() else Response(status=204)

    @extend_schema(request=CommentSerializer, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def comments(self, request, pk=None):
        me, task = request.user, self.locked()
        body = CommentSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        top = task.top
        body.save(task=top, author=me)
        for user, opens in services.talkers(top, me):
            notify([user], "task_comment", name=me.name, title=top.title, text=body.validated_data["text"][:140], task=opens, person=me.pk)
        services.show_all(top)
        return self.answer(task.pk, 201)

    @extend_schema(request=StepSerializer, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def steps(self, request, pk=None):
        task = self.locked()
        if task.part_of_id:
            raise PermissionDenied("The steps of a group task are the same for everyone.")
        self.working(task)
        if task.group:
            self.edit()
        body = StepSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        if task.steps.count() >= 50:
            raise ValidationError({"text": ["At most 50 steps."]})
        body.save(task=task)
        if task.group:
            for part in services.inside(task):
                Step.objects.create(task=part, text=body.validated_data["text"])
                services.show(part)
        services.show(task)
        return self.answer(task.pk, 201)

    @extend_schema(request=StepSerializer, responses=TaskDetailSerializer)
    @action(detail=True, methods=["patch", "delete"], url_path=r"steps/(?P<step>\d+)")
    @transaction.atomic
    def step(self, request, pk=None, step=None):
        task = self.locked()
        row = get_object_or_404(Step, pk=step, task=task)
        if task.part_of_id and (request.method == "DELETE" or set(request.data) - {"done"} or task.assignee_id != request.user.pk or task.removed):
            raise PermissionDenied("Everyone ticks the steps of their own part. The steps themselves are the same for all.")
        self.working(task)
        if task.group:
            self.edit()
            if request.method != "DELETE":
                raise ValidationError({"detail": "Each person ticks the steps in their own part."})
            Step.objects.filter(task__part_of=task, text=row.text, done=False).delete()
            for part in services.inside(task):
                services.show(part)
        if request.method == "DELETE":
            row.delete()
        else:
            body = StepSerializer(row, data=request.data, partial=True)
            body.is_valid(raise_exception=True)
            body.save()
        services.show(task.top)
        services.show(task)
        return self.answer(task.pk)

    @extend_schema(request=inline_serializer("Snooze", {"minutes": serializers.IntegerField(min_value=1, max_value=1440)}), responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def snooze(self, request, pk=None):
        """Snooze the alarm on all devices."""
        minutes = serializers.IntegerField(min_value=1, max_value=1440).run_validation(request.data.get("minutes", 10))
        task = self.alarmed()
        if task.status not in Task.OPEN:
            raise ValidationError({"detail": "This task is finished."})
        services.silence(task)
        task.alarm, task.alarm_at = Task.Alarm.SET, timezone.now() + timedelta(minutes=minutes)
        task.save()
        services.show(task)
        return self.answer(task.pk)

    @extend_schema(request=None, responses=TaskDetailSerializer)
    @action(detail=True, methods=["post"])
    @transaction.atomic
    def stop(self, request, pk=None):
        """Turn off the alarm on all devices."""
        task = self.alarmed()
        services.silence(task)
        task.save()
        services.show(task)
        return self.answer(task.pk)

    def alarmed(self):
        task = self.locked()
        if self.request.user.pk not in {u.pk for u in services.workers(task)}:
            raise PermissionDenied("This is not your alarm.")
        return task


class AlarmsView(APIView):
    """Alarms for the next two weeks, stored on the phone for offline use."""

    permission_classes = [IsMember]

    @extend_schema(responses=TaskSerializer(many=True))
    def get(self, request):
        rows = counted(Task.objects.seen_by(request.user).open()).filter(mine(request.user)).filter(
            Q(alarm=Task.Alarm.RINGING) | Q(alarm=Task.Alarm.SET, alarm_at__lt=timezone.now() + timedelta(days=14))
        ).order_by("alarm_at")[:60]
        return Response(TaskSerializer(rows, many=True, context={"request": request}).data)


class DesksView(APIView):
    """Departments with their current workload. The owner adds new ones."""

    def get_permissions(self):
        return [IsMember() if self.request.method == "GET" else IsOwner()]

    @extend_schema(request=departments.DepartmentSerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        row = departments.add(request.user.company, request.data)
        return Response({"value": row.key, "label": row.name, "about": row.about}, status=201)

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(remembered("desks", request.user, CACHE_SECONDS, lambda: self.count(request)))

    def count(self, request):
        company = request.user.company_id
        people = dict(User.objects.filter(company=company, is_active=True).order_by().values_list("role").annotate(n=Count("id")))
        load = dict(Task.objects.filter(company=company).open().exclude(desk="").order_by().values_list("desk").annotate(n=Count("id")))
        return [
            {"value": d.key, "label": d.name, "about": d.about, "fixed": d.fixed, "people": people.get(d.key, 0), "open": load.get(d.key, 0)}
            for d in Department.objects.filter(company=company)
        ]


class DeskView(APIView):
    """Rename or remove a department."""

    permission_classes = [IsOwner]

    def handle_exception(self, exc):
        return super().handle_exception(NotFound() if isinstance(exc, Department.DoesNotExist) else exc)

    @extend_schema(request=departments.DepartmentSerializer, responses=OpenApiTypes.OBJECT)
    def patch(self, request, key):
        row = departments.edit(request.user.company, key, request.data)
        return Response({"value": row.key, "label": row.name, "about": row.about})

    @extend_schema(parameters=[OpenApiParameter("move_to", str, required=True)], responses={204: None})
    def delete(self, request, key):
        """Its people, tasks and invitations go to the department `move_to`."""
        departments.remove(request.user.company, key, request.query_params.get("move_to", ""))
        return Response(status=204)


class SummaryView(APIView):
    """Personal task counts for the home screen."""

    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(remembered("summary", request.user, CACHE_SECONDS, lambda: self.count(request)))

    def count(self, request):
        me, now, today = request.user, timezone.now(), timezone.localdate()
        first = services.week_of(today, me.company)
        start, tomorrow = services.start_of(today, me.company), services.start_of(today + timedelta(days=1), me.company)
        week, over = services.start_of(first, me.company), services.start_of(first + timedelta(days=7), me.company)
        rows = Task.objects.seen_by(me).filter(mine(me))
        return {"review": Task.objects.to_approve(me).count()} | rows.aggregate(
            today=Count("id", filter=Q(status__in=Task.OPEN, due_at__lt=tomorrow)), late=Count("id", filter=Q(status__in=Task.OPEN, due_at__lt=now)),
            week=Count("id", filter=Q(status__in=Task.OPEN, due_at__gte=week, due_at__lt=over)), open=Count("id", filter=Q(status__in=Task.OPEN)),
            done_today=Count("id", filter=Q(status=S.DONE, done_at__gte=start)), done_week=Count("id", filter=Q(status=S.DONE, done_at__gte=week)),
        )


class DashboardView(APIView):
    """Company-wide statistics for managers, excluding private tasks."""

    permission_classes = [IsManager]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(remembered("dashboard", request.user, CACHE_SECONDS, lambda: self.count(request)))

    def count(self, request):
        company, now, today = request.user.company, timezone.now(), timezone.localdate()
        since = services.start_of(today - timedelta(days=6), company)
        start, tomorrow = services.start_of(today, company), services.start_of(today + timedelta(days=1), company)
        every = Task.objects.filter(company=company, private=False, removed=False).order_by()
        rows = every.filter(part_of=None)  # a group task counts once here, and for each of its people below
        numbers = {
            "open": Count("id", filter=Q(status__in=Task.OPEN)), "late": Count("id", filter=Q(status__in=Task.OPEN, due_at__lt=now)),
            "done": Count("id", filter=Q(status=S.DONE, done_at__gte=since)),
        }
        totals = rows.aggregate(
            **numbers, today=Count("id", filter=Q(status__in=Task.OPEN, due_at__lt=tomorrow)), blocked=Count("id", filter=Q(status=S.BLOCKED)),
            done_today=Count("id", filter=Q(status=S.DONE, done_at__gte=start)), waiting=Count("id", filter=Q(status__in=Task.OPEN, assignee=None, group=False)),
        )
        totals["review"] = Task.objects.to_approve(request.user).count()
        desks = {r.pop("desk"): r for r in rows.exclude(desk="").values("desk").annotate(**numbers)}
        people = {r.pop("assignee"): r for r in every.exclude(assignee=None).values("assignee").annotate(**numbers)}
        none = {"open": 0, "late": 0, "done": 0}
        made = dict(rows.filter(created_at__gte=since).annotate(d=TruncDate("created_at")).values_list("d").annotate(n=Count("id")))
        done = dict(rows.filter(status=S.DONE, done_at__gte=since).annotate(d=TruncDate("done_at")).values_list("d").annotate(n=Count("id")))
        days = [today - timedelta(days=i) for i in range(6, -1, -1)]
        look = counted(Task.objects.filter(company=company, private=False, part_of=None).open()).filter(Q(due_at__lt=now) | Q(status=S.BLOCKED) | Q(priority=3)).order_by("-priority", "due_at")[:8]
        return {
            "totals": totals,
            "days": [{"day": d, "made": made.get(d, 0), "done": done.get(d, 0)} for d in days],
            "desks": [{"value": key, "label": name, **desks.get(key, none)} for key, name in departments.listed(company.pk)],
            "people": [
                {"id": u.pk, "name": u.name, "role_name": u.get_role_display(), **people.get(u.pk, none)}
                for u in company.users.filter(is_active=True).order_by("name")
            ],
            "attention": TaskSerializer(look, many=True, context={"request": request}).data,
        }
