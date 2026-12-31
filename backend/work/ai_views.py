from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from core.views import IsManager, IsMember

from . import ai
from .models import Task
from .views import DashboardView


class Helper(APIView):
    permission_classes, throttle_scope = [IsMember], "ai"

    def reply(self, work):
        try:
            return Response(work())
        except ai.Unavailable as e:
            return Response({"code": "ai", "detail": str(e)}, status=503)


class AiView(APIView):
    """Whether the assistant is set up."""

    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({"on": ai.ready()})


class AiTaskView(Helper):
    @extend_schema(request=inline_serializer("AiTask", {"text": serializers.CharField(max_length=2000)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        text = serializers.CharField(max_length=2000).run_validation(request.data.get("text"))
        return self.reply(lambda: ai.draft(request.user, text))


class AiStepsView(Helper):
    @extend_schema(request=inline_serializer("AiSteps", {"title": serializers.CharField(max_length=200), "notes": serializers.CharField(max_length=4000, required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        title = serializers.CharField(max_length=200).run_validation(request.data.get("title"))
        notes = serializers.CharField(max_length=4000, allow_blank=True).run_validation(request.data.get("notes", ""))
        return self.reply(lambda: {"steps": ai.steps(title, notes)})


class AiReplyView(Helper):
    @extend_schema(request=inline_serializer("AiReply", {"text": serializers.CharField(), "subject": serializers.CharField(required=False), "sender": serializers.CharField(required=False), "wish": serializers.CharField(required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        def field(name, most):
            return serializers.CharField(max_length=most, allow_blank=True).run_validation(request.data.get(name, ""))

        text, subject, sender, wish = field("text", 200_000), field("subject", 500), field("sender", 300), field("wish", 500)
        return self.reply(lambda: {"text": ai.reply(request.user, subject, sender, text, wish)})


class AiDayView(Helper):
    """For the owner and the IT manager. Private tasks, phone numbers and addresses are never sent."""

    permission_classes = [IsManager]

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        company, now = request.user.company, timezone.now()
        board = DashboardView().get(request).data
        rows = Task.objects.filter(company=company, private=False, removed=False).select_related("assignee", "part_of").filter(
            Q(status__in=Task.OPEN) | Q(status=Task.Status.DONE, done_at__gte=now - timedelta(hours=24))
        ).exclude(group=True).order_by("-priority", "due_at")[:120]
        tasks = [{
            "title": t.title, "status": t.status, "priority": t.get_priority_display(), "who": t.assignee.name if t.assignee else f"nobody yet, {t.get_desk_display()}",
            "due": t.due_at and timezone.localtime(t.due_at).strftime("%Y-%m-%d %H:%M"), "late": bool(t.due_at and t.due_at < now and t.status in Task.OPEN),
            "group": bool(t.part_of_id), "opened": bool(t.seen_at) if t.assignee_id and t.assignee_id != t.created_by_id else None,
        } for t in rows]
        numbers = {"totals": board["totals"], "people": [{k: p[k] for k in ("name", "open", "late", "done")} for p in board["people"]]}
        return self.reply(lambda: ai.day(company, numbers, tasks))
