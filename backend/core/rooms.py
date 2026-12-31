"""Conversations: who is in them, how each person sees them, and how far they have read.

Everyone in a company can write to everyone else, one to one, and there is one conversation for all.
A conversation has a key that depends on who looks at it: direct-<the other person> or team.
"""
from django.core.cache import cache
from django.db.models import Count, F, Max, OuterRef, Q, Subquery
from django.http import Http404
from django.utils import timezone

from .live import tell_many
from .models import Mark, Message, Room, User

K = Room.Kind
ONLINE_SECONDS = 75  # apps say hello every 30 seconds


def find(user, key):
    """The room behind a key, saved or not, if this person belongs in it."""
    kind, _, pk = str(key).partition("-")
    if kind == K.TEAM and not pk:
        return Room.objects.filter(company=user.company_id, kind=K.TEAM).first() or Room(company=user.company, kind=K.TEAM)
    person = User.objects.filter(pk=pk, company=user.company_id).first() if pk.isdecimal() and len(pk) < 19 else None
    if kind != K.DIRECT or person is None or person == user:
        raise Http404
    a, b = sorted((user, person), key=lambda u: u.pk)
    room = Room.objects.filter(a=a, b=b).first() or Room(company=user.company, kind=K.DIRECT)
    room.a, room.b = a, b
    return room


def saved(room):
    """The same room in the database. Two first messages at once still make one room."""
    if room.pk:
        return room
    if room.kind == K.DIRECT:
        return Room.objects.get_or_create(a=room.a, b=room.b, defaults={"company": room.company, "kind": room.kind})[0]
    return Room.objects.get_or_create(company=room.company, kind=K.TEAM)[0]


def members(room):
    if room.kind == K.DIRECT:
        return [u for u in (room.a, room.b) if u.is_active]
    return list(User.objects.filter(company=room.company_id, is_active=True))


def key_for(room, user):
    return f"direct-{room.b_id if room.a_id == user.pk else room.a_id}" if room.kind == K.DIRECT else "team"


def name_for(room, user):
    return (room.b if room.a_id == user.pk else room.a).name if room.kind == K.DIRECT else room.company.name


def across(room, user):
    """The ids on the other side: whose reading turns this person's ticks."""
    return [u.pk for u in members(room) if u.pk != user.pk]


def ticks(room, user):
    """How far the other side has received and read. Not shown for the whole team."""
    if room.kind == K.TEAM or not room.pk:
        return {"got": 0, "read": 0}
    m = Mark.objects.filter(room=room, user__in=across(room, user)).aggregate(got=Max("got_id"), read=Max("read_id"))
    return {"got": m["got"] or 0, "read": m["read"] or 0}


def mark(user, room, got=0, read=0):
    """Moves this person's marks forward, never back, and shows it to the others."""
    if not room.pk:
        return
    last = Message.objects.filter(room=room).aggregate(m=Max("id"))["m"] or 0
    read = min(read, last)
    got = max(min(got, last), read)
    entry, _ = Mark.objects.get_or_create(user=user, room=room)
    if got <= entry.got_id and read <= entry.read_id:
        return
    read_more = read > entry.read_id
    entry.got_id, entry.read_id = max(got, entry.got_id), max(read, entry.read_id)
    entry.save(update_fields=["got_id", "read_id"])
    events = []
    if room.kind != K.TEAM:
        people = {u.pk: u for u in members(room)}
        for pk in across(room, user):
            events.append((pk, {"type": "ticks", "chat": key_for(room, people[pk]), **ticks(room, people[pk])}))
    if read_more:  # clears the count on this person's other devices
        events.append((user.pk, {"type": "seen", "chat": key_for(room, user), "read": entry.read_id}))
    tell_many(events)


def typing(user, room):
    tell_many([(u.pk, {"type": "typing", "chat": key_for(room, u), "name": user.name, "user": user.pk}) for u in members(room) if u.pk != user.pk])


# --- Who is online ---


def hello(user):
    """True if this person was not online a moment ago."""
    new = cache.get(f"online:{user.pk}") is None
    cache.set(f"online:{user.pk}", 1, ONLINE_SECONDS)
    return new


def goodbye(user):
    """If another device is still open, its next hello puts the person back online."""
    cache.delete(f"online:{user.pk}")
    now = timezone.now()
    User.objects.filter(pk=user.pk).update(last_seen=now)
    return now


def online(ids):
    return {int(k.split(":")[1]) for k in cache.get_many([f"online:{i}" for i in ids])}


# --- The list ---


def overview(user, message_data):
    """Every conversation this person can have, the newest first."""
    staff = list(User.objects.filter(company=user.company_id))
    here = online([u.pk for u in staff])
    rooms = {}
    for r in Room.objects.filter(Q(kind=K.TEAM) | Q(a=user) | Q(b=user), company=user.company_id).select_related("a", "b", "company").annotate(last=Max("messages__id")):
        rooms[key_for(r, user)] = r
    marks = {m.room_id: m for m in Mark.objects.filter(user=user)}
    seen = Mark.objects.filter(user=user, room=OuterRef("room")).values("read_id")[:1]
    unread = {
        r["room"]: r["n"]
        for r in Message.objects.filter(room__in=[r.pk for r in rooms.values()]).exclude(sender=user).order_by()
        .annotate(seen=Subquery(seen)).filter(Q(seen=None) | Q(id__gt=F("seen"))).values("room").annotate(n=Count("id"))
    }
    last = {m.pk: m for m in Message.objects.filter(pk__in=[r.last for r in rooms.values() if r.last]).select_related("sender").prefetch_related("reactions")}

    def chat(key, kind, name, person=None, people=0):
        room = rooms.get(key)
        message = last.get(room.last) if room else None
        if message and room.last > (marks[room.pk].got_id if room.pk in marks else 0):
            mark(user, room, got=room.last)  # it has arrived on this person's device now
        t = ticks(room, user) if message and message.sender_id == user.pk else {"got": 0, "read": 0}
        return {
            "key": key, "kind": kind, "name": name, "person": person.pk if person else None, "role": person.role if person else "",
            "online": bool(person and person.pk in here), "last_seen": person.last_seen if person else None,
            "people": people, "unread": unread.get(room.pk, 0) if room else 0, **t, "last": message_data(message, key) if message else None,
        }

    active = [u for u in staff if u.is_active]
    chats = [chat("team", K.TEAM, user.company.name, people=len(active))]
    for u in staff:
        key = f"direct-{u.pk}"
        if u.pk != user.pk and (u.is_active or (key in rooms and rooms[key].last)):
            chats.append(chat(key, K.DIRECT, u.name, u))
    chats.sort(key=lambda c: (-(c["last"]["id"] if c["last"] else 0), c["kind"] == K.DIRECT, c["name"].lower()))
    return {"unread": sum(c["unread"] for c in chats), "chats": chats}
