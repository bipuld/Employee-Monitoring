from datetime import timedelta

from django.conf import settings
from django.db.models import F, Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import User
from core.regions import zone
from core.serializers import picture_type
from core.views import IsManager, IsMember

from . import ai
from .models import Task
from .views import DashboardView


MOST_SOUND, MOST_PHOTO = 4_000_000, 3_000_000  # bytes; the website and the app send far less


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
        on = ai.ready(request.user.company)
        return Response({"on": on, "set_up": ai.ready(), "voice": on and bool(settings.AI_VOICE_MODELS), "photo": on and bool(settings.AI_PHOTO_MODELS)})


class AiTaskView(Helper):
    @extend_schema(request=inline_serializer("AiTask", {"text": serializers.CharField(max_length=2000)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        text = serializers.CharField(max_length=2000).run_validation(request.data.get("text"))
        return self.reply(lambda: ai.draft(request.user, text))


def upload(request, limit):
    """The raw request body, or None when it is empty or too large."""
    length = request.META.get("CONTENT_LENGTH") or "0"
    data = b"" if length.isdecimal() and int(length) > limit else request._request.read(limit + 1)
    return data if 0 < len(data) <= limit else None


class AiVoiceView(Helper):
    """A short recording as text. It is not kept."""

    @extend_schema(request={"application/octet-stream": bytes}, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        sound = upload(request, MOST_SOUND)
        if sound is None:
            return Response({"code": "too_large", "detail": "This recording is too long."}, status=413)
        if not ai.sound_type(sound):
            return Response({"code": "not_supported", "detail": "This is not a recording."}, status=415)
        # Names help to spell them, but also pull other languages towards Latin letters, so only for tasks.
        names = User.objects.filter(company=request.user.company_id, is_active=True).values_list("name", flat=True)[:40] if request.query_params.get("task") else []
        return self.reply(lambda: {"text": ai.hear(sound, ", ".join(names))})


class AiPhotoView(Helper):
    """A task from a photo. The photo is not kept."""

    @extend_schema(request={"application/octet-stream": bytes}, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        photo = upload(request, MOST_PHOTO)
        if photo is None:
            return Response({"code": "too_large", "detail": "This photo is too large."}, status=413)
        kind = picture_type(photo)
        if not kind:
            return Response({"code": "not_supported", "detail": "Use a JPEG, PNG or WebP photo."}, status=415)
        return self.reply(lambda: ai.draft(request.user, "", (kind, photo)))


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
            Q(status__in=Task.UNSETTLED) | Q(status=Task.Status.DONE, done_at__gte=now - timedelta(hours=24))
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
            Q(status__in=Task.UNSETTLED) | Q(status=Task.Status.DONE, done_at__gte=now - timedelta(days=7))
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
