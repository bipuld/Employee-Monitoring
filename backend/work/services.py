"""The rules for tasks: who hears of what, when an alarm rings, and what comes after a repeating task."""
import calendar
from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.live import tell_many
from core.models import MANAGERS, User
from core.notify import notify
from core.regions import zone

from .models import Event, Step, Task

RING_MINUTES = 10  # then it gives up
TOO_OLD = timedelta(hours=1)  # after the server was off, nobody is woken by yesterday's alarm
LATE_AFTER = timedelta(minutes=15)
A, S = Task.Alarm, Task.Status


def audience(task):
    """Everyone who may see the task."""
    people = User.objects.filter(company=task.company_id, is_active=True)
    if task.private:
        return list(people.filter(pk=task.created_by_id))
    return [u for u in people if u.role in MANAGERS or u.pk in (task.created_by_id, task.assignee_id) or (task.desk and u.role == task.desk)]


def show(task, also=(), gone=False):
    """Every open app that shows the task gets the news. `also`: ids that saw it before."""
    ids = {u.pk for u in audience(task)} | {i for i in also if i}
    tell_many((i, {"type": "task", "id": task.pk, "gone": gone}) for i in ids)


def workers(task):
    """Whose alarm it is: the assignee, else the desk, else the maker. In a group each part rings for its own person."""
    if task.group:
        return []
    if task.assignee_id:
        return [task.assignee] if task.assignee.is_active else []
    if task.desk:
        return list(User.objects.filter(company=task.company_id, role=task.desk, is_active=True))
    return [task.created_by] if task.created_by and task.created_by.is_active else []


def set_alarm(task):
    """After the due time or the alarm changed. A moment that has passed already does not ring."""
    at = task.due_at - timedelta(minutes=task.alarm_before) if task.due_at and task.alarm_before is not None and not task.group else None
    task.alarm_at = at
    task.alarm = A.SET if at and at > timezone.now() - timedelta(minutes=1) and task.status in Task.OPEN else A.OFF
    task.late_told = False


def silence(task):
    """Stops the ringing on every device."""
    ringing = task.alarm == A.RINGING
    task.alarm = A.OFF
    if ringing:
        tell_many((u.pk, {"type": "alarm_off", "task": task.pk}) for u in workers(task))


def log(task, actor, what, detail=""):
    Event.objects.create(task=task, actor=actor, what=what, detail=str(detail)[:200])


def give_out(task, me):
    """Tells the person or the desk that there is work."""
    if task.assignee_id and task.assignee_id != me.pk:
        notify([task.assignee], "task_new", name=me.name, title=task.title, task=task.pk, person=me.pk)
    elif task.desk and not task.assignee_id:
        desk = User.objects.filter(company=task.company_id, role=task.desk, is_active=True).exclude(pk=me.pk)
        notify(desk, "task_desk", name=me.name, title=task.title, task=task.pk, person=me.pk)


def next_due(due, repeat, company, now=None):
    """The same time of day, on the next day that fits and is still ahead."""
    if not due or repeat == Task.Repeat.NONE:
        return None
    tz, now = zone(company), now or timezone.now()
    local = due.astimezone(tz)
    day, clock, wanted = local.date(), local.time(), local.day
    months = 0
    while True:
        if repeat == Task.Repeat.MONTHLY:
            months += 1  # counted from the first, so the 31st comes back after a short month
            y, m = divmod(local.year * 12 + local.month - 1 + months, 12)
            day = local.date().replace(year=y, month=m + 1, day=min(wanted, calendar.monthrange(y, m + 1)[1]))
        else:
            day += timedelta(days=7 if repeat == Task.Repeat.WEEKLY else 1)
            if repeat == Task.Repeat.WEEKDAYS and day.weekday() in rest_days(company):
                continue
        at = datetime.combine(day, clock, tz)
        if at > now:
            return at


def rest_days(company):
    """Saturday in Nepal, Saturday and Sunday elsewhere."""
    return (5,) if company.country == "NP" else (5, 6)


def week_of(day, company):
    """The first day of the week: Sunday in Nepal and the United States, Monday elsewhere."""
    back = (day.weekday() + 1) % 7 if company.country in ("NP", "US") else day.weekday()
    return day - timedelta(days=back)


def start_of(day, company):
    return datetime.combine(day, time.min, zone(company))


# --- Making and changing, with data that the serializer has checked ---


def create(me, data):
    data = dict(data)
    steps, people = data.pop("steps", []), data.pop("people", [])
    if data.get("everyone"):
        people = all_staff(me.company, me)
        if not people:
            raise ValidationError({"people": ["There is nobody else in the team yet."]})
    data["group"] = bool(people)
    if not people and not data.get("assignee") and not data.get("desk"):
        data["assignee"] = me
    task = Task(company=me.company, created_by=me, **data)
    set_alarm(task)
    task.save()
    Step.objects.bulk_create(Step(task=task, text=t) for t in steps if t.strip())
    log(task, me, "created")
    if task.group:
        add_people(task, people, me)
    else:
        give_out(task, me)
    show(task)
    return task


def edit(task, data, me):
    data = dict(data)
    people = data.pop("people", None)
    if people and "everyone" not in data:
        data["everyone"] = False
    if data.get("everyone"):
        people = all_staff(task.company, task.created_by)
    before = (task.assignee_id, task.desk, task.due_at, task.alarm_before)
    saw = [u.pk for u in audience(task)]
    if task.alarm == A.RINGING:
        silence(task)
    for name, value in data.items():
        setattr(task, name, value)
    if not task.group and not task.assignee_id and not task.desk:
        task.assignee = task.created_by or me
    if task.assignee_id != before[0]:
        task.seen_at = task.started_at = None
    if (task.due_at, task.alarm_before) != before[2:]:
        set_alarm(task)
    task.save()
    what = "due" if task.due_at != before[2] else "edited"
    if task.group:
        told = [p for p in inside(task) if p.status in Task.OPEN and p.assignee_id != me.pk] if set(data) - {"everyone"} else []
        share(task)
        if people is not None:
            set_people(task, people, me)
        if told:
            log(task, me, what)
            for part in told:
                if part.assignee and part.assignee.is_active and (people is None or part.assignee in people):
                    notify([part.assignee], "task_changed", title=task.title, what=what, task=part.pk, person=me.pk)
        return settle(task)
    if (task.assignee_id, task.desk) != before[:2]:
        log(task, me, "assigned", task.assignee.name if task.assignee else task.get_desk_display())
        give_out(task, me)
    elif data:
        log(task, me, what)
        if task.assignee and task.assignee != me:
            notify([task.assignee], "task_changed", title=task.title, what=what, task=task.pk, person=me.pk)
    show(task, also=saw)


def delete(task):
    for one in (task, *task.parts.select_related("assignee")):
        silence(one)
        show(one, gone=True)
    task.delete()


def change_status(task, status, me):
    if status == task.status:
        return
    now, task.status = timezone.now(), status
    if task.assignee_id == me.pk:
        task.seen_at = task.seen_at or now
        if status in (S.DOING, S.DONE):
            task.started_at = task.started_at or now
    if status in Task.OPEN:
        task.done_at = task.done_by = None
        set_alarm(task)
    else:
        silence(task)
        task.done_at, task.done_by = (now, me) if status == S.DONE else (None, None)
    if status == S.DOING and not task.assignee_id and (task.desk == me.role or not task.desk):
        task.assignee = me  # whoever starts it has it
    task.save()
    log(task, me, status)
    if task.part_of_id:
        group = task.part_of
        log(group, me, status)
        if status in (S.DONE, S.BLOCKED) and group.created_by and group.created_by.is_active and group.created_by_id != me.pk:
            notify([group.created_by], "task_done" if status == S.DONE else "task_blocked", name=me.name, title=group.title, task=group.pk, person=me.pk)
        show(task)
        return settle(group)
    others = {u.pk: u for u in (task.created_by, task.assignee) if u and u.pk != me.pk and u.is_active}
    if status == S.DONE:
        notify(others.values(), "task_done", name=me.name, title=task.title, task=task.pk, person=me.pk)
        repeat(task)
    else:
        notify(others.values(), "task_changed", title=task.title, what=status, task=task.pk, person=me.pk)
    show(task)


# --- Group tasks: one part for each person ---


def all_staff(company, maker=None):
    """Everyone with an open account, but not the person who gives the task."""
    return list(User.objects.filter(company=company, is_active=True).exclude(pk=maker.pk if maker else None))


def inside(group):
    """The parts that count: of everyone who was not taken off."""
    return group.parts.filter(removed=False).select_related("assignee")


SHARED = ("title", "notes", "priority", "due_at", "alarm_before")


def add_people(group, people, me=None):
    """Gives each person a part and tells them. Someone who was taken off starts again."""
    steps = list(group.steps.all())
    old = {p.assignee_id: p for p in group.parts.all()}
    for person in people:
        part = old.get(person.pk)
        if part and not part.removed:
            continue
        part = part or Task(company=group.company, created_by=group.created_by, assignee=person, part_of=group)
        part.removed, part.status = False, S.TODO
        part.seen_at = part.started_at = part.done_at = part.done_by = None
        for name in SHARED:
            setattr(part, name, getattr(group, name))
        set_alarm(part)
        part.save()
        part.steps.all().delete()
        Step.objects.bulk_create(Step(task=part, text=s.text) for s in steps)
        log(part, me or group.created_by, "created")
        log(group, me, "assigned", person.name)
        by = me or group.created_by
        if not by or person.pk != by.pk:
            notify([person], "task_new", name=by.name if by else group.company.name, title=group.title, task=part.pk, person=by.pk if by else None)
        show(part)


def take_off(part, me=None):
    """The part stays in the list of the group, so nothing that happened is lost."""
    if part.removed:
        return
    silence(part)
    part.removed = True
    if part.status in Task.OPEN:
        part.status = S.CANCELLED
    part.save()
    log(part.part_of, me, "removed", part.assignee.name if part.assignee else "")
    if part.assignee and part.assignee.is_active and (not me or part.assignee_id != me.pk):
        notify([part.assignee], "task_removed", title=part.title, task=part.pk)
    show(part)


def set_people(group, people, me):
    wanted = {p.pk for p in people}
    for part in inside(group):
        if part.assignee_id not in wanted:
            part.part_of = group
            take_off(part, me)
    add_people(group, people, me)


def share(group):
    """After the group task was edited, every part says the same."""
    for part in inside(group):
        moved = (part.due_at, part.alarm_before) != (group.due_at, group.alarm_before)
        for name in SHARED:
            setattr(part, name, getattr(group, name))
        if moved:
            silence(part)
            set_alarm(part)
        part.save()
        show(part)


def settle(group):
    """The state of the group follows from its parts. Nobody can set it to done by hand."""
    if group.status != S.CANCELLED:
        states = set(inside(group).values_list("status", flat=True))
        new = (
            S.DONE if states == {S.DONE} else S.BLOCKED if S.BLOCKED in states
            else S.DOING if states & {S.DOING, S.DONE} else S.TODO
        )
        if new != group.status:
            group.status, group.done_at = new, timezone.now() if new == S.DONE else None
            if new == S.DOING:
                group.started_at = group.started_at or timezone.now()
            group.save()
            if new == S.DONE:
                log(group, None, "all_done")
                if group.created_by and group.created_by.is_active:
                    notify([group.created_by], "task_all", title=group.title, task=group.pk)
        if new == S.DONE:
            repeat(group)
    show(group)


def cancel_group(group, me):
    """Stops the work of everyone who is not finished yet."""
    group.status, group.done_at = S.CANCELLED, None
    group.save()
    log(group, me, S.CANCELLED)
    for part in inside(group).filter(status__in=Task.OPEN):
        silence(part)
        part.status = S.CANCELLED
        part.save()
        if part.assignee and part.assignee.is_active and part.assignee_id != me.pk:
            notify([part.assignee], "task_changed", title=group.title, what=S.CANCELLED, task=part.pk, person=me.pk)
        show(part)
    show(group)


def reopen_group(group, me):
    group.status = S.TODO
    group.save()
    log(group, me, S.TODO)
    for part in inside(group).filter(status=S.CANCELLED):
        part.status = S.TODO
        set_alarm(part)
        part.save()
        if part.assignee and part.assignee.is_active and part.assignee_id != me.pk:
            notify([part.assignee], "task_changed", title=group.title, what=S.TODO, task=part.pk, person=me.pk)
        show(part)
    settle(group)


def person_left(user):
    """A closed account must not hold up a group for ever."""
    for part in Task.objects.filter(assignee=user, removed=False, part_of__status__in=Task.OPEN, status__in=Task.OPEN).select_related("part_of__company", "part_of__created_by", "assignee"):
        take_off(part)
        settle(part.part_of)


def person_joined(user):
    """Open tasks for all staff are also for someone new."""
    rows = Task.objects.open().filter(company=user.company_id, group=True, everyone=True).filter(Q(due_at=None) | Q(due_at__gt=timezone.now()))
    for group in rows.select_related("company", "created_by"):
        add_people(group, [user])
        settle(group)


def repeat(task, now=None):
    due = next_due(task.due_at, task.repeat, task.company, now)
    if due is None or Task.objects.filter(follows=task).exists():
        return None
    new = Task(
        company=task.company, title=task.title, notes=task.notes, created_by=task.created_by, desk=task.desk, private=task.private,
        assignee=None if task.desk else task.assignee, priority=task.priority, due_at=due, repeat=task.repeat, alarm_before=task.alarm_before, follows=task,
        group=task.group, everyone=task.everyone,
    )
    set_alarm(new)
    new.save()
    Step.objects.bulk_create(Step(task=new, text=s.text) for s in task.steps.all())
    log(new, task.created_by, "created", "repeat")
    if new.group:
        maker = new.created_by
        add_people(new, all_staff(new.company, maker) if new.everyone else [p.assignee for p in inside(task) if p.assignee and p.assignee.is_active])
    show(new)
    return new


# --- By the clock (work/tasks.py) ---


def next_ring(now=None):
    """When ring() has something to do again, as far as is known now."""
    now = now or timezone.now()
    tasks, times = Task.objects.all(), []
    for found, field, wait in (
        (tasks.open().filter(alarm=A.SET), "alarm_at", timedelta()),
        (tasks.filter(alarm=A.RINGING), "alarm_at", timedelta(minutes=RING_MINUTES)),
        (tasks.open().filter(late_told=False), "due_at", LATE_AFTER),
        (tasks.open().filter(group=True, next=None).exclude(repeat=Task.Repeat.NONE), "due_at", timedelta()),
    ):
        first = found.filter(**{f"{field}__gt": now - wait}).order_by(field).values_list(field, flat=True).first()
        if first:
            times.append(first + wait)
    return min(times, default=None)


def ring(now=None):
    """Rings what is due, gives up on what nobody answered, and says once that a task is late."""
    now = now or timezone.now()
    rung = 0
    whole = Task.objects.select_related("company", "assignee", "created_by")
    for task in whole.open().filter(alarm=A.SET, alarm_at__lte=now):
        state = A.RINGING if task.alarm_at > now - TOO_OLD else A.OFF
        with transaction.atomic():
            # The database decides, so two workers at once ring only once.
            if not Task.objects.filter(pk=task.pk, alarm=A.SET, alarm_at=task.alarm_at).update(alarm=state) or state == A.OFF:
                continue
            notify(workers(task), "task_alarm", title=task.title, task=task.pk)
            show(task)
            rung += 1
    for task in whole.filter(alarm=A.RINGING, alarm_at__lte=now - timedelta(minutes=RING_MINUTES)):
        with transaction.atomic():
            silence(task)
            Task.objects.filter(pk=task.pk, alarm=A.RINGING).update(alarm=A.OFF)
    for task in whole.open().filter(late_told=False, due_at__lte=now - LATE_AFTER):
        with transaction.atomic():
            if Task.objects.filter(pk=task.pk, late_told=False).update(late_told=True) and task.due_at > now - timedelta(days=1):
                # In a group each person hears of their own part, and the maker once of the whole.
                people = {u.pk: u for u in [*workers(task), None if task.part_of_id else task.created_by] if u and u.is_active}
                notify(people.values(), "task_late", title=task.title, task=task.pk)
    # One person who never finishes must not stop the next round for all others.
    for pk in whole.open().filter(group=True, due_at__lte=now, next=None).exclude(repeat=Task.Repeat.NONE).values_list("pk", flat=True):
        with transaction.atomic():
            repeat(whole.select_for_update(of=("self",)).get(pk=pk), now)
    return rung
