from datetime import timedelta

from django.db.models import F, Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from core.regions import zone
from core.views import IsManager, IsMember

from . import ai
from .models import Task
from .views import DashboardView


class Helper(APIView):
    permission_classes, throttle_scope = [IsMember], "ai"

    def reply(self, work):
        if not self.request.user.company.assistant:
            return Response({"code": "ai", "detail": "The owner has switched the assistant off."}, status=503)
        try:
            return Response(work())
        except ai.Unavailable as e:
            return Response({"code": "ai", "detail": str(e)}, status=503)


class AiView(APIView):
    """Whether the assistant is configured."""

    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({"on": ai.ready(request.user.company), "set_up": ai.ready()})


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
        if not text.strip():
            if not wish.strip():
                raise serializers.ValidationError({"wish": ["Write what the email should say."]})
            return self.reply(lambda: ai.letter(request.user, wish))
        return self.reply(lambda: {"text": ai.reply(request.user, subject, sender, text, wish)})


class AiDayView(Helper):
    """Daily summary for managers. Private tasks and contact details are never sent."""

    permission_classes = [IsManager]

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        company, now = request.user.company, timezone.now()
        board = DashboardView().get(request).data
        rows = Task.objects.filter(company=company, private=False, removed=False).select_related("assignee", "part_of").filter(
            Q(status__in=Task.OPEN) | Q(status=Task.Status.DONE, done_at__gte=now - timedelta(hours=24))
        ).exclude(group=True).order_by("-priority", "due_at")[:60]
        # A free plan reads about 8000 tokens a minute, so the list stays short.
        tasks = [{
            "title": t.title, "status": t.status, "priority": t.get_priority_display(), "who": t.assignee.name if t.assignee else f"nobody yet, {t.get_desk_display()}",
            "due": t.due_at and timezone.localtime(t.due_at).strftime("%Y-%m-%d %H:%M"), "late": bool(t.due_at and t.due_at < now and t.status in Task.OPEN),
            "group": bool(t.part_of_id), "opened": bool(t.seen_at) if t.assignee_id and t.assignee_id != t.created_by_id else None,
        } for t in rows]
        numbers = {"totals": board["totals"], "people": [{k: p[k] for k in ("name", "open", "late", "done")} for p in board["people"]]}
        return self.reply(lambda: ai.day(company, numbers, tasks))


def text_of(request, name, most, blank=True):
    return serializers.CharField(max_length=most, allow_blank=blank).run_validation(request.data.get(name, ""))


class AiAskView(Helper):
    """Questions about the work. Only tasks that the person may see are used, and never private ones."""

    @extend_schema(request=inline_serializer("AiAsk", {"text": serializers.CharField(max_length=500), "before": serializers.ListField(child=serializers.CharField(), required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        text, user, now = text_of(request, "text", 500, blank=False), request.user, timezone.now()
        before = serializers.ListField(child=serializers.CharField(max_length=3000, allow_blank=True), max_length=6).run_validation(request.data.get("before", []))
        rows = Task.objects.seen_by(user).filter(private=False, removed=False).select_related("assignee").filter(
            Q(status__in=Task.OPEN) | Q(status=Task.Status.DONE, done_at__gte=now - timedelta(days=7))
        ).order_by(F("due_at").asc(nulls_last=True), "-priority")[:70]
        here = zone(user.company)
        tasks = [{
            "id": t.pk, "title": t.title[:120], "status": t.get_status_display(), "priority": t.get_priority_display(),
            "who": ("me" if t.assignee_id == user.pk else t.assignee.name) if t.assignee else f"nobody yet, {t.get_desk_display()}",
            "due": t.due_at and t.due_at.astimezone(here).strftime("%a %Y-%m-%d %H:%M"), "late": bool(t.due_at and t.due_at < now and t.status in Task.OPEN),
        } for t in rows]
        return self.reply(lambda: ai.question(user, text, [b[:600] for b in before], tasks))


class AiMailView(Helper):
    @extend_schema(request=inline_serializer("AiMail", {"text": serializers.CharField(), "subject": serializers.CharField(required=False), "sender": serializers.CharField(required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        text, subject, sender = text_of(request, "text", 200_000, blank=False), text_of(request, "subject", 500), text_of(request, "sender", 300)
        return self.reply(lambda: ai.brief(subject, sender, text))


class AiWriteView(Helper):
    @extend_schema(request=inline_serializer("AiWrite", {"text": serializers.CharField(max_length=4000), "way": serializers.ChoiceField(list(ai.WAYS))}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        text, way = text_of(request, "text", 4000, blank=False), serializers.ChoiceField(list(ai.WAYS)).run_validation(request.data.get("way"))
        return self.reply(lambda: {"text": ai.rewrite(text, way)})
