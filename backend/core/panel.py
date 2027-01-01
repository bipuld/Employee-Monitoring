"""Admin dashboard and shared admin helpers. Private tasks, messages and emails are excluded."""
import copy
import csv
from datetime import timedelta

from django import forms
from django.conf import settings
from django.db.models import Count, Q
from django.http import HttpResponse
from django.utils import timezone

from . import firebase, mail
from . import departments
from .models import Company, Invitation, User


def companies(request):
    """The companies this administrator works on: superusers on all, others on their own."""
    return Company.objects.all() if request.user.is_superuser else Company.objects.filter(pk=request.user.company_id)


def may_manage(request, company_id):
    return request.user.is_superuser or bool(company_id and company_id == request.user.company_id and request.user.manages)


def acting_for(request, company):
    """The request as if its superuser were an owner of the company, for code shared with the portal. Never save this user."""
    if not request.user.is_superuser:
        return request
    acting = copy.copy(request)
    acting.user = copy.copy(request.user)
    acting.user.company, acting.user.role = company, User.Role.OWNER
    return acting


def first_company(request):
    """The company chosen in the address (?company=1), or the only one there is."""
    rows = companies(request)
    asked = request.GET.get("company", "")
    found = list(rows.filter(pk=asked) if asked.isdigit() else rows[:2])
    return found[0] if len(found) == 1 else None


class PersonChoices(forms.ModelMultipleChoiceField):
    """People with the name of their company."""

    def label_from_instance(self, user):
        return f"{user.company.name}: {user.name}"


def tasks():
    from work.models import Task

    return Task.objects.filter(private=False, part_of=None)


def late(request):
    """Badge count for the Tasks menu item."""
    return tasks().open().filter(due_at__lt=timezone.now()).count() or ""


def dashboard(request, context):
    from work.ai import ready

    from .app_version import app_page, newest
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
    waiting = dict(opened.exclude(desk="").order_by().values_list("desk").annotate(n=Count("pk")))
    staffed = dict(User.objects.filter(is_active=True, company__isnull=False).order_by().values_list("role").annotate(n=Count("pk")))
    desks = [{"value": k, "label": name, "open": waiting.get(k, 0), "people": staffed.get(k, 0)} for k, name in departments.choices()]
    desks = sorted(desks, key=lambda d: (-d["open"], -d["people"]))[:8]
    most = max(1, *(d["open"] for d in desks))
    for d in desks:
        d["part"] = round(d["open"] / most * 100)
    groups = []
    for g in opened.filter(group=True).select_related("created_by")[:5]:
        states = list(g.parts.filter(removed=False).values_list("status", flat=True))
        done = states.count("done")
        groups.append({"task": g, "done": done, "all": len(states), "part": round(done / max(1, len(states)) * 100), "blocked": states.count("blocked")})
    staff = User.objects.filter(is_active=True, company__isnull=False)
    late_ones = Q(due_at__lt=now)
    by_company = {row["company"]: row for row in opened.order_by().values("company").annotate(open=Count("pk"), late=Count("pk", filter=late_ones))}
    firms = [
        {"company": c, "staff": c.staff_all, "open": by_company.get(c.pk, {}).get("open", 0), "late": by_company.get(c.pk, {}).get("late", 0)}
        for c in companies(request).annotate(staff_all=Count("users", filter=Q(users__is_active=True))).order_by("name")[:12]
    ]
    context.update(
        app_page=app_page(request), app_file=settings.APP_DOWNLOAD_URL, app_version=newest()["version"],
        firms=firms,
        numbers=[
            {"label": "Companies", "n": Company.objects.count(), "hint": f"{Company.objects.filter(created_at__gte=now - timedelta(days=30)).count()} new in 30 days"},
            {"label": "Open tasks", "n": opened.count(), "hint": f"{opened.filter(due_at__lt=midnight + timedelta(days=1)).count()} due by tonight", "to": "?status__in=todo,doing,blocked"},
            {"label": "Late", "n": opened.filter(due_at__lt=now).count(), "hint": "past their time", "bad": True},
            {"label": "Blocked", "n": opened.filter(status=Task.Status.BLOCKED).count(), "hint": "need help to go on", "bad": True},
            {"label": "Done today", "n": rows.filter(done_at__gte=midnight).count(), "hint": f"{sum(d['done'] for d in days)} in 7 days"},
            {"label": "Staff", "n": staff.count(), "hint": f"{staff.filter(last_seen__gte=now - timedelta(minutes=15)).count()} seen in the last 15 min"},
        ],
        days=days, desks=desks, groups=groups,
        events=Event.objects.filter(task__private=False).select_related("actor", "task__company").order_by("-id")[:8],
        waiting=Invitation.objects.filter(accepted_at=None, expires_at__gt=now).count(),
        checks=[
            {"label": "Email sending", "on": mail.ready(), "hint": "Without it, invitation links are passed on by hand."},
            {"label": "AI assistant", "on": ready(), "hint": "Needs an API key in backend/.env."},
            {"label": "Phone push", "on": firebase.ready() or settings.PUSH_ENABLED, "hint": "Calls ring on a sleeping phone only with FIREBASE_KEY."},
            {"label": "Safe for the internet", "on": not settings.DEBUG, "hint": "This is a local development server (DEBUG=1)."},
        ],
    )
    return context


def safe(value):
    """Escape values that a spreadsheet would run as formulas (CSV injection)."""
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
    """Read-only admin."""

    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
