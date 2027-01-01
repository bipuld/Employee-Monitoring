"""In-app notifications, also delivered through Expo push and web push."""
import json
import logging
import urllib.request
from datetime import date

from django.conf import settings
from django.db import transaction

from days.bs import MONTHS_NE, digits, to_bs

from .live import tell
from .models import Notification, PushDevice, User

log = logging.getLogger(__name__)
EXPO_URL = "https://exp.host/--/api/v2/push/send"

TEXT = {
    "en": {
        "task_new": ("New task from {name}", "{title}"),
        "task_desk": ("New task for your department", "{title}, from {name}"),
        "task_changed": ("Task changed", "{title}: {what}"),
        "task_done": ("Task done", "{name} finished: {title}"),
        "task_blocked": ("{name} is blocked", "{title}"),
        "task_all": ("Everyone has finished", "{title}"),
        "task_removed": ("You were taken off a task", "{title}"),
        "task_taken": ("{name} took your task", "{title}"),
        "task_passed": ("{name} passed your task on", "{title}, to {to}"),
        "task_back": ("A task needs someone new", "{title}. {name} no longer works here."),
        "task_review": ("Work to approve", "{name} finished: {title}"),
        "task_ok": ("{name} accepted the work", "{title}"),
        "task_return": ("{name} sent the work back", "{title}: {text}"),
        "task_file": ("{name} added a file", "{title}: {text}"),
        "task_comment": ("{name} on {title}", "{text}"),
        "task_alarm": ("Task alarm", "{title}"),
        "task_late": ("Task is late", "{title}"),
        "mail_new": ("New email from {name}", "{title}"),
        "missed_call": ("Missed call", "{name} called you"),
        "joined": ("{name} joined the team", "{role}"),
        "event_new": ("New in the calendar, from {name}", "{title}, {date}"),
        "event_soon": ("{when}", "{title}"),
    },
    "ne": {
        "task_new": ("{name} बाट नयाँ काम", "{title}"),
        "task_desk": ("तपाईंको डेस्कको नयाँ काम", "{title}, {name} बाट"),
        "task_changed": ("काम फेरियो", "{title}: {what}"),
        "task_done": ("काम सकियो", "{name} ले सक्नुभयो: {title}"),
        "task_blocked": ("{name} को काम रोकियो", "{title}"),
        "task_all": ("सबैले काम सके", "{title}"),
        "task_removed": ("तपाईंलाई कामबाट हटाइयो", "{title}"),
        "task_taken": ("{name} ले तपाईंको काम लिनुभयो", "{title}"),
        "task_passed": ("{name} ले तपाईंको काम अरूलाई दिनुभयो", "{title}, {to}"),
        "task_back": ("कामलाई नयाँ मान्छे चाहियो", "{title}. {name} अब यहाँ काम गर्नुहुन्न।"),
        "task_review": ("स्वीकृत गर्नुपर्ने काम", "{name} ले सक्नुभयो: {title}"),
        "task_ok": ("{name} ले काम स्वीकृत गर्नुभयो", "{title}"),
        "task_return": ("{name} ले काम फिर्ता पठाउनुभयो", "{title}: {text}"),
        "task_file": ("{name} ले फाइल थप्नुभयो", "{title}: {text}"),
        "task_comment": ("{name}, {title} मा", "{text}"),
        "task_alarm": ("कामको अलार्म", "{title}"),
        "task_late": ("काम ढिला भयो", "{title}"),
        "mail_new": ("{name} बाट नयाँ इमेल", "{title}"),
        "missed_call": ("छुटेको कल", "{name} ले कल गर्नुभएको थियो"),
        "joined": ("{name} टोलीमा आउनुभयो", "{role}"),
        "event_new": ("{name} ले पात्रोमा थप्नुभयो", "{title}, {date}"),
        "event_soon": ("{when}", "{title}"),
    },
}
WHAT = {
    "en": {"todo": "to do", "doing": "started", "blocked": "blocked", "done": "done", "cancelled": "cancelled", "due": "new time", "edited": "edited"},
    "ne": {"todo": "गर्न बाँकी", "doing": "सुरु भयो", "blocked": "रोकियो", "done": "सकियो", "cancelled": "रद्द", "due": "नयाँ समय", "edited": "सम्पादन"},
}

# Groups for filtering and muting. Alarms cannot be muted.
GROUPS = {
    "tasks": ("task_new", "task_desk", "task_changed", "task_done", "task_late", "task_blocked", "task_all", "task_removed", "task_taken", "task_passed", "task_back", "task_review", "task_ok", "task_return"),
    "comments": ("task_comment", "task_file"),
    "people": ("missed_call", "joined"),
    "mail": ("mail_new",),
    "alarm": ("task_alarm",),
    "calendar": ("event_new", "event_soon"),
}
GROUP_OF = {kind: group for group, kinds in GROUPS.items() for kind in kinds}
CAN_MUTE = ("tasks", "comments", "people", "mail", "calendar")


class _Blank(dict):
    def __missing__(self, key):
        return ""


def _when(lead, language, clock=""):
    if lead == "soon":
        return f"आज {clock} बजे" if language == "ne" else f"Today at {clock}"
    if language == "ne":
        return {0: "आज", 1: "भोलि"}.get(lead) or f"{digits(lead)} दिनमा"
    return {0: "Today", 1: "Tomorrow"}.get(lead) or f"In {lead} days"


def _date(iso, language):
    day = date.fromisoformat(iso)
    if language == "en":
        return f"{day.day} {day:%B %Y}"
    y, m, d = to_bs(day)
    return f"{digits(y)} {MONTHS_NE[m - 1]} {digits(d)}"


def render(notification, language):
    title, body = TEXT[language][notification.kind]
    params = _Blank(notification.params)
    if "what" in params:
        params["what"] = WHAT[language].get(params["what"], params["what"])
    if "role" in params:
        params["role"] = dict(User.Role.choices).get(params["role"], params["role"])  # older ones keep the key
    if "when" in params:
        params["when"] = _when(params["when"], language, params.get("clock", ""))
    if "day" in params:
        params["date"] = _date(params["day"], language)
    if language == "ne" and params.get("title_ne"):
        params["title"] = params["title_ne"]
    return title.format_map(params), body.format_map(params).strip()


def place(params):
    """Portal URL for a notification."""
    if params.get("day"):
        return f"/calendar?day={params['day']}"
    if params.get("mail"):
        return "/mail"
    if params.get("task"):
        return f"/tasks/{params['task']}"
    return f"/messages/direct-{params['person']}" if params.get("person") else "/"


def notify(users, kind, **params):
    """Store the notification, send it to connected clients and queue push messages."""
    person = params.get("person")
    face = User.objects.filter(pk=person).values_list("photo", flat=True).first() if person else ""
    for user in users:
        quiet = GROUP_OF[kind] in user.muted
        n = Notification.objects.create(user=user, kind=kind, params=params)
        title, body = render(n, user.language)
        tell(user.pk, {"type": "notice", "id": n.pk, "kind": kind, "title": title, "body": body, "task": params.get("task"), "person": person, "day": params.get("day"), "quiet": quiet})
        if quiet:
            continue
        data = {"kind": kind, **({"person": person} if person else {}), **({"task": params["task"]} if params.get("task") else {}), **({"day": params["day"]} if params.get("day") else {})}
        push(user, title, body, data, photo=face, url=place(params))


def push(user, title, body, data, photo="", **look):
    """Add the action category for replying or answering from the notification."""
    from . import jobs, tasks

    kind = "call" if "call" in data else "message" if "chat" in data else "alarm" if data.get("kind") == "task_alarm" else "news"
    seconds = 40 if kind == "call" else 12 * 3600  # calls expire quickly, the rest waits until the device is online
    phones = list(user.devices.all())
    messages = [
        {"to": device.token, "title": title, "body": body[:180], "sound": "alarm.wav" if kind == "alarm" else "ring.wav" if kind == "call" else "default",
         "channelId": {"call": "calls", "message": "messages", "alarm": "alarms", "news": "tasks"}[kind],
         **({"categoryId": kind} if kind != "news" else {}), "priority": "high", "data": data}
        for device in phones if device.token.startswith("Expo")
    ]
    browsers = list(user.browsers.values_list("pk", flat=True))
    if browsers:
        payload = {"title": title, "body": body[:240], "lang": user.language, "photo": f"/api/photo/{photo}/" if photo else "", **{k: v for k, v in look.items() if v}, **data}
        transaction.on_commit(lambda: [jobs.run(tasks.send_browser, b, payload, seconds) for b in browsers])
    _wake(phones, for_android(kind, title, body, data), seconds)
    if messages and settings.PUSH_ENABLED:
        transaction.on_commit(lambda: jobs.run(tasks.send_push, messages))


def for_android(kind, title, body, data):
    """Calls and alarms wake the app, which rings by itself. Android shows the others without starting it."""
    if kind == "call":
        return {"kind": "call", "call": data["call"], "name": title, "text": body, "group": "1" if data.get("group") else ""}
    if kind == "alarm":
        return {"kind": "alarm", "task": data.get("task", ""), "name": body}
    return {"title": title, "message": body[:180], "channelId": "messages" if kind == "message" else "tasks", "body": json.dumps(data, ensure_ascii=False)}


def _wake(phones, data, seconds):
    from . import firebase, jobs, tasks

    ids = [d.pk for d in phones if not d.token.startswith("Expo")]
    if ids and firebase.ready():
        transaction.on_commit(lambda: [jobs.run(tasks.send_phone, pk, data, seconds) for pk in ids])


def stop_ringing(users, call):
    """The call was answered, declined or given up, so their phones go quiet."""
    _wake(list(PushDevice.objects.filter(user__in=users)), {"kind": "call_over", "call": str(call.pk)}, 40)


def _send_all(messages):
    """Return True if the push service accepted the messages."""
    try:
        for i in range(0, len(messages), 100):  # Expo accepts 100 per request
            _send(messages[i : i + 100])
    except Exception as e:
        log.warning("Push failed: %s", type(e).__name__)
        return False
    return True


def _send(batch):
    request = urllib.request.Request(EXPO_URL, data=json.dumps(batch).encode(), headers={"Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=10) as response:
        tickets = json.load(response).get("data", [])
    dead = [m["to"] for m, t in zip(batch, tickets) if t.get("details", {}).get("error") == "DeviceNotRegistered"]
    if dead:
        PushDevice.objects.filter(token__in=dead).delete()
