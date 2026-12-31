"""What is on which day for one person, and the reminders."""
from datetime import date, datetime, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core.live import tell_many
from core.models import Company, User
from core.notify import notify
from core.regions import zone

from . import bs, festivals
from .models import Entry, Moved, Told

MORNING, EVENING = 8, 20  # reminders come between these hours of the company's clock
SOON = timedelta(minutes=30)


def nepali(company):
    return company.country == "NP"


def _dates(entry, first, last):
    """The first days on which it happens within the span. A yearly event starts with its own date."""
    if not entry.yearly:
        return [entry.date]
    out = []
    if entry.yearly == Entry.Yearly.BS:
        _, m, d = bs.to_bs(entry.date)
        for y in range(bs.to_bs(first)[0], bs.to_bs(last)[0] + 1):
            out.append(bs.to_ad(y, m, min(d, bs.month_length(y, m))))
    else:
        for y in range(first.year, last.year + 1):
            try:
                out.append(entry.date.replace(year=y))
            except ValueError:
                out.append(date(y, 2, 28))  # 29 February
    return [d for d in out if d >= entry.date]


def as_dict(entry, day, user=None):
    return {
        "key": f"entry-{entry.pk}", "id": entry.pk, "title": entry.title, "title_ne": "", "kind": entry.kind, "date": day, "days": entry.days,
        "time": entry.time and entry.time.strftime("%H:%M"), "off": "all" if entry.kind == Entry.Kind.HOLIDAY and entry.everyone else "", "who": "", "expected": False, "moved": False, "year": None,
        "everyone": entry.everyone, "remind": entry.remind, "notes": entry.notes, "yearly": entry.yearly, "first": entry.date, "by": entry.created_by.name,
        "mine": bool(user and may_change(user, entry)),
    }


def may_change(user, entry):
    return entry.created_by_id == user.pk or (entry.everyone and entry.company_id == user.company_id and user.manages)


def happenings(company, first, last, user=None):
    """Festivals and events in order. Without a user: only what is for everyone."""
    moved = {(m.key, m.year): m.date for m in Moved.objects.filter(company=company)}
    found = festivals.between(first, last, nepali(company))
    # One that was moved into the span from outside it, or out of it.
    for (key, year), day in moved.items():
        if day and first <= day <= last and nepali(company) and not any(f["key"] == key and f["year"] == year for f in found):
            found += [{**f, "year": year} for f in festivals.of_year(year) if f["key"] == key]
    out = []
    for f in found:
        at = moved.get((f["key"], f["year"]), f["date"])
        if at and first <= at <= last:
            out.append({
                "id": None, "kind": "festival", "days": 1, "time": None, "everyone": True, "remind": [0, 1] if f["off"] == "all" else [0], "notes": "", "yearly": "", "first": at, "by": "", "mine": False,
                **f, "date": at, "moved": at != f["date"], "expected": f["expected"] and (f["key"], f["year"]) not in moved,
            })
    rows = Entry.objects.filter(company=company).select_related("created_by")
    rows = rows.filter(Q(everyone=True) | Q(created_by=user)) if user else rows.filter(everyone=True)
    for entry in rows:
        reach = first - timedelta(days=entry.days - 1)  # one that is still going on
        out += [as_dict(entry, d, user) for d in _dates(entry, reach, last) if reach <= d <= last]
    return sorted(out, key=lambda e: (e["date"], e["off"] != "all", e["time"] or "", e["title"]))


def on(events, day):
    return [e for e in events if e["date"] <= day < e["date"] + timedelta(days=e["days"])]


# --- Changes ---


def show(company, entry=None):
    """Every open calendar looks again."""
    people = User.objects.filter(company=company, is_active=True)
    if entry and not entry.everyone:
        people = people.filter(pk=entry.created_by_id)
    tell_many((u, {"type": "calendar"}) for u in people.values_list("pk", flat=True))


def announce(entry, me, today):
    """A new event for everyone is told at once, so nobody misses one that is entered on the day itself."""
    if not entry.everyone or entry.date + timedelta(days=entry.days - 1) < today and not entry.yearly:
        return
    people = User.objects.filter(company=entry.company_id, is_active=True).exclude(pk=me.pk)
    notify(people, "event_new", name=me.name, title=entry.title, day=entry.date.isoformat(), person=me.pk)
    # The reminder that would follow in the same minutes is not needed.
    lead = (entry.date - today).days
    if lead in entry.remind:
        Told.objects.get_or_create(company_id=entry.company_id, key=f"{entry.date}:{lead}:entry-{entry.pk}")


# --- Reminders ---


def _tell(people, lead, events, **more):
    if people and events:
        notify(
            people, "event_soon", when=lead, title=", ".join(e["title"] for e in events)[:240], title_ne=", ".join(e["title_ne"] or e["title"] for e in events)[:240],
            day=(events[0]["date"]).isoformat(), **more,
        )


def _new(company, key):
    return Told.objects.get_or_create(company=company, key=key)[1]


def remind_company(company, now):
    local = now.astimezone(zone(company))
    today = local.date()
    people = {u.pk: u for u in User.objects.filter(company=company, is_active=True)}
    if not people:
        return
    groups = [(None, list(people.values()))] + [(people[pk], [people[pk]]) for pk in Entry.objects.filter(company=company, everyone=False, created_by__in=people).values_list("created_by", flat=True).distinct()]
    for owner, hearers in groups:
        events = [e for e in happenings(company, today, today + timedelta(days=30), owner) if e["date"] >= today and (owner is None or not e["everyone"])]
        with transaction.atomic():
            if MORNING <= local.hour < EVENING:
                for lead in sorted({n for e in events for n in e["remind"]}):
                    day = today + timedelta(days=lead)
                    due = [e for e in events if e["date"] == day and lead in e["remind"] and _new(company, f"{day}:{lead}:{e['key']}")]
                    _tell(hearers, lead, due)
            for e in events:
                if e["time"] and e["date"] == today:
                    at = datetime.combine(today, datetime.strptime(e["time"], "%H:%M").time(), zone(company))
                    if now <= at <= now + SOON and _new(company, f"{today}:soon:{e['time']}:{e['key']}"):
                        _tell(hearers, "soon", [e], clock=e["time"])


def remind(now=None):
    now = now or timezone.now()
    for company in Company.objects.filter(users__is_active=True).distinct():
        remind_company(company, now)
    Told.objects.filter(created_at__lt=now - timedelta(days=60)).delete()
