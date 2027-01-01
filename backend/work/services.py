"""Task business logic: notifications, alarms, repeats and group tasks."""
import calendar
from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.cache import changed
from core.live import tell_many
from core.models import MANAGERS, User
from core.notify import notify
from core.regions import zone

from .models import Comment, Event, Step, Task

RING_MINUTES = 10  # then it gives up
TOO_OLD = timedelta(hours=1)  # after the server was off, nobody is woken by yesterday's alarm
LATE_AFTER = timedelta(minutes=15)
A, S = Task.Alarm, Task.Status


def audience(task):
    """Users who can see the task."""
    people = User.objects.filter(company=task.company_id, is_active=True)
    if task.private:
        return list(people.filter(pk=task.created_by_id))
    return [u for u in people if u.role in MANAGERS or u.pk in (task.created_by_id, task.assignee_id) or (task.desk and u.role == task.desk)]


def show(task, also=(), gone=False):
    """Push the task to connected clients. `also` holds ids that could see it before."""
    changed(task.company_id)
    ids = {u.pk for u in audience(task)} | {i for i in also if i}
    tell_many((i, {"type": "task", "id": task.pk, "gone": gone}) for i in ids)


def at_desk(task):
    """Users who can take a desk task. While nobody works at the desk, the managers hear of it."""
    people = User.objects.filter(company=task.company_id, is_active=True)
    return list(people.filter(role=task.desk)) or list(people.filter(role__in=MANAGERS))


def may_work(task, user):
    """Once someone has a task, colleagues at the desk can read it but no longer change its progress."""
    return user.manages or task.assignee_id in (None, user.pk) or task.created_by_id == user.pk


def may_pass(task, user):
    """The one who has the task, the desk it waits at, its maker and the managers can pass it on."""
    if task.group or task.part_of_id or task.private or task.status not in Task.OPEN:
        return False
    return user.manages or user.pk in (task.created_by_id, task.assignee_id) or (not task.assignee_id and task.desk == user.role)


def may_approve(task, user):
    """The maker and the managers check the work, but nobody checks their own. The owner answers to no one."""
    if task.group or task.removed:
        return False
    return task.created_by_id == user.pk or user.role == User.Role.OWNER or (user.manages and task.assignee_id != user.pk)


def may_lift(task, user):
    """Whether this user can switch the approval off. Managers cannot do it for their own work."""
    if task.group:
        return task.created_by_id == user.pk or user.role == User.Role.OWNER or not inside(task).filter(assignee=user).exists()
    return may_approve(task, user)


def approvers(task):
    """Users who are told about finished work: the maker, else the managers."""
    if task.created_by and task.created_by.is_active and may_approve(task, task.created_by):
        return [task.created_by]
    return [u for u in User.objects.filter(company=task.company_id, is_active=True, role__in=MANAGERS) if may_approve(task, u)]


def workers(task):
    """Users the alarm rings for: the assignee, else the desk, else the creator."""
    if task.group:
        return []
    if task.assignee_id:
        return [task.assignee] if task.assignee.is_active else []
    if task.desk:
        return at_desk(task)
    return [task.created_by] if task.created_by and task.created_by.is_active else []


def set_alarm(task):
    """Recalculate the alarm after a change. Times in the past are ignored."""
    at = task.due_at - timedelta(minutes=task.alarm_before) if task.due_at and task.alarm_before is not None and not task.group else None
    task.alarm_at = at
    task.alarm = A.SET if at and at > timezone.now() - timedelta(minutes=1) and task.status in Task.OPEN else A.OFF
    task.late_told = False


def silence(task):
    """Stop the alarm on all devices."""
    ringing = task.alarm == A.RINGING
    task.alarm = A.OFF
    if ringing:
        tell_many((u.pk, {"type": "alarm_off", "task": task.pk}) for u in workers(task))


def log(task, actor, what, detail=""):
    Event.objects.create(task=task, actor=actor, what=what, detail=str(detail)[:200])


def give_out(task, me):
    """Notify the assignee or the desk about a new task."""
    if task.assignee_id and task.assignee_id != me.pk:
        notify([task.assignee], "task_new", name=me.name, title=task.title, task=task.pk, person=me.pk)
    elif task.desk and not task.assignee_id:
        notify([u for u in at_desk(task) if u.pk != me.pk], "task_desk", name=me.name, title=task.title, task=task.pk, person=me.pk)


def next_due(due, repeat, company, now=None):
    """Next future occurrence, at the same time of day."""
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
    """Weekend days: Saturday in Nepal, Saturday and Sunday elsewhere."""
    return (5,) if company.country == "NP" else (5, 6)


def week_of(day, company):
    """First day of the week: Sunday in Nepal and the US, Monday elsewhere."""
    back = (day.weekday() + 1) % 7 if company.country in ("NP", "US") else day.weekday()
    return day - timedelta(days=back)


def start_of(day, company):
    return datetime.combine(day, time.min, zone(company))


# --- Create and update (validated data) ---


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
    before, had = (task.assignee_id, task.desk, task.due_at, task.alarm_before), task.assignee
    if data.get("desk", task.desk) != task.desk:
        data.setdefault("assignee", None)  # another desk: whoever is there takes it
    saw = [u.pk for u in audience(task)]
    if task.alarm == A.RINGING:
        silence(task)
    for name, value in data.items():
        setattr(task, name, value)
    if not task.group and not task.assignee_id and not task.desk:
        task.assignee = task.created_by or me
    if task.assignee_id != before[0]:
        start_over(task)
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
        if had and had.pk != task.assignee_id:
            tell_off(task, had, me)
    elif data:
        log(task, me, what)
        if task.assignee and task.assignee != me:
            notify([task.assignee], "task_changed", title=task.title, what=what, task=task.pk, person=me.pk)
    show(task, also=saw)


def start_over(task):
    """For someone new nothing has been opened or started yet."""
    task.seen_at = task.started_at = None
    task.sent_back = ""
    if task.status == S.REVIEW:
        task.status = S.TODO
        set_alarm(task)
    elif task.status in Task.OPEN:
        task.status = S.TODO


def tell_off(task, person, me=None):
    """Tell someone that a task is no longer theirs."""
    if person.is_active and (not me or person.pk != me.pk):
        notify([person], "task_removed", title=task.title)


def take(task, me):
    task.assignee = me
    task.save()
    log(task, me, "taken")
    if task.created_by and task.created_by.is_active and task.created_by_id != me.pk:
        notify([task.created_by], "task_taken", name=me.name, title=task.title, task=task.pk, person=me.pk)
    show(task)


def pass_on(task, me, desk="", person=None, note=""):
    """Send a task to another desk or person, or back to the desk it came from. Its maker keeps following it."""
    saw, had = [u.pk for u in audience(task)], task.assignee
    silence(task)
    if person:
        task.desk = task.desk if person.role == task.desk else ""
    else:
        task.desk = desk
    task.assignee = person
    start_over(task)
    set_alarm(task)
    task.save()
    to = person.name if person else task.get_desk_display()
    log(task, me, "passed", to)
    if note:
        Comment.objects.create(task=task, author=me, text=note)
    give_out(task, me)
    if had and had != person:
        tell_off(task, had, me)
    maker = task.created_by
    if maker and maker.is_active and maker not in (me, person):
        notify([maker], "task_passed", name=me.name, title=task.title, to=to, task=task.pk, person=me.pk)
    show(task, also=saw)


def delete(task, me=None):
    for one in (task, *task.parts.select_related("assignee")):
        if one.assignee and one.status in Task.UNSETTLED and not one.removed:
            tell_off(one, one.assignee, me)
        silence(one)
        show(one, gone=True)
    task.delete()


def change_status(task, status, me, final=False):
    """Move a task on. Work that needs approval waits for it, unless `final` or finished by someone who may approve it."""
    takes = status in (S.DOING, S.BLOCKED, S.DONE) and not task.assignee_id and (task.desk == me.role or not task.desk)
    if status != task.status and takes:
        task.assignee = me  # whoever works on it has it
    if status == S.DONE and task.approval and not final and not may_approve(task, me):
        status = S.REVIEW
    if status == task.status:
        return
    now, task.status = timezone.now(), status
    if task.assignee_id == me.pk:
        task.seen_at = task.seen_at or now
        if status in (S.DOING, S.REVIEW, S.DONE):
            task.started_at = task.started_at or now
    if status in (S.REVIEW, S.DONE):
        task.sent_back = ""
    if status in Task.OPEN:
        task.done_at = task.done_by = None
        set_alarm(task)
    else:
        silence(task)
        task.done_at, task.done_by = (now, me) if status == S.DONE else (None, None)
    task.save()
    log(task, me, status)
    if status == S.REVIEW:
        notify([u for u in approvers(task) if u.pk != me.pk], "task_review", name=me.name, title=task.title, task=task.pk, person=me.pk)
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
    elif status != S.REVIEW:
        notify(others.values(), "task_changed", title=task.title, what=status, task=task.pk, person=me.pk)
    if status in (S.REVIEW, S.DONE):
        repeat(task)  # the next round does not wait for the approval
    show(task)


def accept(task, me):
    """Approve finished work. `done_at` is the time of the approval."""
    task.status, task.done_at, task.done_by, task.sent_back = S.DONE, timezone.now(), task.assignee or me, ""
    task.save()
    answer(task, me, "accepted", "task_ok")


def send_back(task, me, reason):
    """Return finished work to the one who did it, with what is missing."""
    if task.assignee and not task.assignee.is_active:
        raise ValidationError({"detail": f"{task.assignee.name} no longer works here. Accept the work, or give the task to someone else."})
    task.status, task.done_at, task.done_by, task.sent_back = S.DOING, None, None, reason
    set_alarm(task)
    task.save()
    answer(task, me, "returned", "task_return", reason)


def answer(task, me, what, kind, reason=""):
    """Tell the one who did the work, and the maker when a manager answered for them."""
    who = task.assignee.name if task.assignee else ""
    log(task, me, what, f"{who}: {reason}" if reason else who)
    people = {u.pk: u for u in (task.assignee, task.created_by) if u and u.is_active and u.pk != me.pk}
    notify(people.values(), kind, name=me.name, title=task.title, task=task.pk, person=me.pk, **({"text": reason[:140]} if reason else {}))
    show(task)
    if task.part_of_id:
        log(task.part_of, me, what, who)  # the reason stays between the two
        settle(task.part_of)


def talkers(top, me):
    """Who hears about a comment or a file: [(user, task id to open)]. Members of a group open their own part."""
    seen = {u.pk: u for u in audience(top)}
    talk = {top.created_by_id, top.assignee_id, *Comment.objects.filter(task=top).values_list("author", flat=True)}
    parts = {p.assignee_id: p for p in inside(top)} if top.group else {}
    seen |= {i: p.assignee for i, p in parts.items() if p.assignee and p.assignee.is_active}
    if top.group and (me.pk == top.created_by_id or me.pk not in parts):
        talk |= set(parts)  # from the one who gave it: everyone hears it
    if top.desk and not top.assignee_id:
        talk |= {u.pk for u in at_desk(top)}  # nobody has it yet, so the whole desk hears it
    return [(seen[i], parts[i].pk if i in parts else top.pk) for i in talk - {me.pk, None} if i in seen]


def show_all(top):
    """Refresh a task and, for a group, every part."""
    show(top)
    if top.group:
        for part in inside(top):
            show(part)


# --- Group tasks: one part for each person ---


def all_staff(company, maker=None):
    """Active staff, excluding the task creator."""
    return list(User.objects.filter(company=company, is_active=True).exclude(pk=maker.pk if maker else None))


def inside(group):
    """Active parts, excluding removed members."""
    return group.parts.filter(removed=False).select_related("assignee")


SHARED = ("title", "notes", "priority", "due_at", "alarm_before", "approval")


def add_people(group, people, me=None):
    """Create a part for each person and notify them. Removed members are reactivated."""
    steps = list(group.steps.all())
    old = {p.assignee_id: p for p in group.parts.all()}
    for person in people:
        part = old.get(person.pk)
        if part and not part.removed:
            continue
        part = part or Task(company=group.company, created_by=group.created_by, assignee=person, part_of=group)
        part.removed, part.status, part.sent_back = False, S.TODO, ""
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
    """Remove a member but keep their part for the history."""
    if part.removed:
        return
    silence(part)
    part.removed = True
    if part.status in Task.UNSETTLED:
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
    """Copy changes of the group task to its parts."""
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
    """Derive the group status from its parts."""
    if group.status != S.CANCELLED:
        states = set(inside(group).values_list("status", flat=True))
        new = (
            S.DONE if states == {S.DONE} else S.BLOCKED if S.BLOCKED in states
            else S.REVIEW if states and states <= {S.DONE, S.REVIEW}
            else S.DOING if states & {S.DOING, S.REVIEW, S.DONE} else S.TODO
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
        if new in (S.REVIEW, S.DONE):
            repeat(group)
    show(group)


def cancel_group(group, me):
    """Cancel all unfinished parts."""
    group.status, group.done_at = S.CANCELLED, None
    group.save()
    log(group, me, S.CANCELLED)
    for part in inside(group).filter(status__in=Task.UNSETTLED):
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
    """Remove a deactivated user from open group tasks."""
    for part in Task.objects.filter(assignee=user, removed=False, part_of__status__in=Task.OPEN, status__in=Task.OPEN).select_related("part_of__company", "part_of__created_by", "assignee"):
        take_off(part)
        settle(part.part_of)
    # Work from others goes back to the desk, else to the one who gave it, so nothing waits for someone who is gone.
    single = Task.objects.open().filter(assignee=user, group=False, part_of=None, private=False).exclude(created_by=user)
    for task in single.select_related("company", "created_by", "assignee"):
        silence(task)
        maker = task.created_by if task.created_by and task.created_by.is_active else None
        if not task.desk and not maker and user.role not in MANAGERS:
            task.desk = user.role
        task.assignee = None if task.desk else maker or User.objects.filter(company=task.company_id, role=User.Role.OWNER, is_active=True).first()
        start_over(task)
        set_alarm(task)
        task.save()
        log(task, None, "assigned", task.assignee.name if task.assignee else task.get_desk_display())
        told = [task.assignee] if task.assignee else at_desk(task)
        notify(told, "task_back", name=user.name, title=task.title, task=task.pk)
        show(task)


def person_joined(user):
    """Add a new user to open tasks for all staff."""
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
        assignee=None if task.desk else task.assignee, priority=task.priority, due_at=due, repeat=task.repeat, alarm_before=task.alarm_before, approval=task.approval, follows=task,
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
    """Time of the next known work for ring()."""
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
    """Ring due alarms, time out unanswered ones and send late notices once."""
    now = now or timezone.now()
    rung = 0
    whole = Task.objects.select_related("company", "assignee", "created_by")
    for task in whole.open().filter(alarm=A.SET, alarm_at__lte=now):
        state = A.RINGING if task.alarm_at > now - TOO_OLD else A.OFF
        with transaction.atomic():
            # Conditional update, so concurrent workers ring only once.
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
                # Members are notified about their own part, the creator once for the group.
                people = {u.pk: u for u in [*workers(task), None if task.part_of_id else task.created_by] if u and u.is_active}
                notify(people.values(), "task_late", title=task.title, task=task.pk)
    # Create the next round even if someone has not finished the current one.
    for pk in whole.open().filter(group=True, due_at__lte=now, next=None).exclude(repeat=Task.Repeat.NONE).values_list("pk", flat=True):
        with transaction.atomic():
            repeat(whole.select_for_update(of=("self",)).get(pk=pk), now)
    return rung
