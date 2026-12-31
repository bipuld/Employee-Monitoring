"""The first page of the control panel, and what its pages share. Private tasks, messages and emails never appear."""
import csv
from datetime import timedelta

from django.conf import settings
from django.http import HttpResponse
from django.utils import timezone

from . import mail
from .models import DESKS, Invitation, User


def tasks():
    from work.models import Task

    return Task.objects.filter(private=False, part_of=None)


def late(request):
    """The red number beside Tasks."""
    return tasks().open().filter(due_at__lt=timezone.now()).count() or ""


def dashboard(request, context):
    from work.ai import ready
    from work.models import Event, Task

    now, today = timezone.now(), timezone.localdate()
    midnight = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
    rows, opened = tasks(), tasks().open()
    days = []
    for back in range(6, -1, -1):
        start = midnight - timedelta(days=back)
        end = start + timedelta(days=1)
        days.append({"day": today - timedelta(days=back), "made": rows.filter(created_at__gte=start, created_at__lt=end).count(), "done": rows.filter(done_at__gte=start, done_at__lt=end).count()})
    top = max(1, *(d[k] for d in days for k in ("made", "done")))
    for d in days:
        d["made_part"], d["done_part"] = round(d["made"] / top * 100), round(d["done"] / top * 100)
    desks = [{"value": d.value, "label": d.label, "open": opened.filter(desk=d.value).count(), "people": User.objects.filter(role=d.value, is_active=True).count()} for d in DESKS]
    most = max(1, *(d["open"] for d in desks))
    for d in desks:
        d["part"] = round(d["open"] / most * 100)
    groups = []
    for g in opened.filter(group=True).select_related("created_by")[:5]:
        states = list(g.parts.filter(removed=False).values_list("status", flat=True))
        done = states.count("done")
        groups.append({"task": g, "done": done, "all": len(states), "part": round(done / max(1, len(states)) * 100), "blocked": states.count("blocked")})
    staff = User.objects.filter(is_active=True)
    context.update(
        no_company=not request.user.company_id,
        numbers=[
            {"label": "Open tasks", "n": opened.count(), "hint": f"{opened.filter(due_at__lt=midnight + timedelta(days=1)).count()} due by tonight", "to": "?status__in=todo,doing,blocked"},
            {"label": "Late", "n": opened.filter(due_at__lt=now).count(), "hint": "past their time", "bad": True},
            {"label": "Blocked", "n": opened.filter(status=Task.Status.BLOCKED).count(), "hint": "need help to go on", "bad": True},
            {"label": "Done today", "n": rows.filter(done_at__gte=midnight).count(), "hint": f"{sum(d['done'] for d in days)} in 7 days"},
            {"label": "Staff", "n": staff.count(), "hint": f"{staff.filter(last_seen__gte=now - timedelta(minutes=15)).count()} seen in the last 15 min"},
        ],
        days=days, desks=desks, groups=groups,
        events=Event.objects.filter(task__private=False).select_related("actor", "task").order_by("-id")[:8],
        waiting=Invitation.objects.filter(accepted_at=None, expires_at__gt=now).count(),
        checks=[
            {"label": "Email sending", "on": mail.ready(), "hint": "Without it, invitation links are passed on by hand."},
            {"label": "AI assistant", "on": ready(), "hint": "Needs an Anthropic key in backend/.env."},
            {"label": "Phone push", "on": settings.PUSH_ENABLED, "hint": "Only for an installed phone app."},
            {"label": "Safe for the internet", "on": not settings.DEBUG, "hint": "This is a local development server (DEBUG=1)."},
        ],
    )
    return context


def safe(value):
    """A spreadsheet runs text that starts like a formula. This keeps it text."""
    text = "" if value is None else str(value)
    return f"'{text}" if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def as_csv(name, head, lines):
    answer = HttpResponse("\ufeff", content_type="text/csv; charset=utf-8")
    answer["Content-Disposition"] = f'attachment; filename="{name}-{timezone.localdate()}.csv"'
    out = csv.writer(answer)
    out.writerow(head)
    out.writerows([safe(v) for v in line] for line in lines)
    return answer


class ReadOnly:
    """Can be looked at, not changed."""

    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
