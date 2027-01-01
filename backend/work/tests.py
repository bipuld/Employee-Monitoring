import io
import json
from datetime import datetime, timedelta
from unittest.mock import patch
from urllib.error import HTTPError
from zoneinfo import ZoneInfo

from django.core.cache import cache
from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from core.models import Company, Notification, User

from . import services
from .models import Task

R = User.Role


class Base(APITestCase):
    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Test Travels")
        self.n = 0
        self.owner, self.it, self.desk, self.desk2, self.call = (self.person(n, r) for n, r in (
            ("Owner", R.OWNER), ("Ina IT", R.IT_MANAGER), ("Resa", R.RESERVATION), ("Resi", R.RESERVATION), ("Cal", R.CALL)))
        other = Company.objects.create(name="Other")
        self.stranger = self.person("Stranger", R.OWNER, other)

    def person(self, name, role, company=None):
        self.n += 1
        return User.objects.create_user(f"98000001{self.n:02d}", "a-long-pass-1", name=name, role=role, company=company or self.company)

    def as_(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def make(self, user, **data):
        r = self.as_(user).post("/api/tasks/", {"title": "A task", **data}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        return r.data

    def ids(self, user, **ask):
        r = self.as_(user).get("/api/tasks/", ask)
        self.assertEqual(r.status_code, 200, r.data)
        return {t["id"] for t in r.data["results"]}

    def soon(self, **delta):
        return (timezone.now() + timedelta(**delta)).isoformat()


class WhoSeesWhat(Base):
    def test_a_task_without_anyone_is_for_its_maker(self):
        self.assertEqual(self.make(self.call)["assignee"], self.call.pk)

    def test_only_those_concerned_see_a_task(self):
        t = self.make(self.call, assignee=self.desk.pk)["id"]
        for user, sees in ((self.owner, True), (self.it, True), (self.desk, True), (self.call, True), (self.desk2, False), (self.stranger, False)):
            self.assertEqual(self.as_(user).get(f"/api/tasks/{t}/").status_code, 200 if sees else 404, user.name)

    def test_private_is_hidden_from_the_owner_too(self):
        t = self.make(self.call, private=True)["id"]
        self.assertEqual(self.as_(self.owner).get(f"/api/tasks/{t}/").status_code, 404)
        self.assertEqual(self.as_(self.owner).get("/api/dashboard/").data["totals"]["open"], 0)
        self.assertNotIn(t, self.ids(self.owner, scope="all"))

    def test_private_cannot_be_given_to_someone(self):
        for extra in ({"assignee": self.desk.pk}, {"desk": "it_manager"}):
            r = self.as_(self.call).post("/api/tasks/", {"title": "x", "private": True, **extra}, format="json")
            self.assertEqual(r.status_code, 400)

    def test_no_one_of_another_company_can_be_chosen(self):
        self.assertEqual(self.as_(self.owner).post("/api/tasks/", {"title": "x", "assignee": self.stranger.pk}, format="json").status_code, 400)

    def test_colleague_can_work_on_it_but_not_rewrite_or_delete(self):
        t = self.make(self.owner, assignee=self.desk.pk)["id"]
        c = self.as_(self.desk)
        self.assertEqual(c.patch(f"/api/tasks/{t}/", {"title": "Mine"}, format="json").status_code, 403)
        self.assertEqual(c.delete(f"/api/tasks/{t}/").status_code, 403)
        self.assertEqual(c.post(f"/api/tasks/{t}/status/", {"status": "doing"}, format="json").data["status"], "doing")
        self.assertEqual(self.as_(self.owner).delete(f"/api/tasks/{t}/").status_code, 204)


class Desks(Base):
    def test_anyone_can_send_work_to_the_it_desk(self):
        t = self.make(self.call, desk="it_manager", title="Printer is broken")
        self.assertIsNone(t["assignee"])
        self.assertIn(t["id"], self.ids(self.it))
        self.assertIn(t["id"], self.ids(self.call, scope="sent"))
        self.assertNotIn(t["id"], self.ids(self.call))
        self.assertTrue(Notification.objects.filter(user=self.it, kind="task_desk").exists())

    def test_the_first_to_take_it_has_it(self):
        t = self.make(self.owner, desk="reservation")["id"]
        self.assertEqual(self.as_(self.call).post(f"/api/tasks/{t}/take/").status_code, 404)
        self.assertEqual(self.as_(self.desk).post(f"/api/tasks/{t}/take/").data["assignee"], self.desk.pk)
        self.assertEqual(self.as_(self.desk2).post(f"/api/tasks/{t}/take/").status_code, 409)
        self.assertNotIn(t, self.ids(self.desk2))
        self.assertIn(t, self.ids(self.desk2, scope="desk"))

    def told(self, user, kind):
        return Notification.objects.filter(user=user, kind=kind).count()

    def act(self, user, task, path, **body):
        return self.as_(user).post(f"/api/tasks/{task}/{path}/", body, format="json")

    def test_a_task_goes_from_desk_to_desk_and_its_maker_follows(self):
        t = self.make(self.call, desk="reservation", title="Refund")["id"]
        self.act(self.desk, t, "take")
        self.assertEqual(self.told(self.call, "task_taken"), 1)
        self.act(self.desk, t, "status", status="doing")
        r = self.act(self.desk, t, "pass", desk="it_manager", note="The system refuses it")
        self.assertEqual(r.status_code, 204)  # no longer theirs to see
        self.assertEqual((self.told(self.it, "task_desk"), self.told(self.call, "task_passed")), (1, 1))
        now = self.as_(self.call).get(f"/api/tasks/{t}/").data
        self.assertEqual((now["desk"], now["assignee"], now["status"], now["started_at"]), ("it_manager", None, "todo", None))
        self.assertEqual(now["comments"][0]["text"], "The system refuses it")
        self.assertIn("passed", [e["what"] for e in now["events"]])
        self.assertEqual(self.act(self.it, t, "take").data["assignee"], self.it.pk)
        self.act(self.it, t, "status", status="done")
        self.assertEqual(self.told(self.call, "task_done"), 1)

    def test_handed_back_and_passed_to_a_person(self):
        t = self.make(self.owner, desk="reservation")["id"]
        self.act(self.desk, t, "take")
        self.assertIsNone(self.act(self.desk, t, "pass", desk="reservation").data["assignee"])
        self.assertEqual(self.told(self.desk2, "task_desk"), 2)
        self.assertEqual(self.act(self.desk, t, "pass", desk="reservation").status_code, 400)
        self.assertEqual(self.act(self.desk, t, "pass", assignee=self.call.pk).status_code, 204)
        self.assertIn(t, self.ids(self.call))
        self.assertEqual(self.as_(self.desk2).get(f"/api/tasks/{t}/").status_code, 404)

    def test_who_may_not_pass_on(self):
        t = self.make(self.owner, desk="reservation")["id"]
        self.act(self.desk, t, "take")
        self.assertEqual(self.act(self.desk2, t, "pass", desk="call").status_code, 403)
        self.assertEqual(self.act(self.call, t, "pass", desk="call").status_code, 404)
        self.assertEqual(self.act(self.desk, t, "pass", assignee=self.stranger.pk).status_code, 400)
        self.assertEqual(self.act(self.desk, t, "pass").status_code, 400)
        self.assertEqual(self.act(self.desk, t, "pass", desk="owner").status_code, 400)
        self.act(self.desk, t, "status", status="done")
        self.assertEqual(self.act(self.desk, t, "pass", desk="call").status_code, 403)
        mine = self.make(self.call, private=True)["id"]
        self.assertEqual(self.act(self.call, mine, "pass", desk="reservation").status_code, 403)

    def test_a_colleague_does_not_finish_what_someone_else_took(self):
        t = self.make(self.owner, desk="reservation", steps=["One"])
        step = t["steps"][0]["id"] if "steps" in t else None
        self.act(self.desk, t["id"], "take")
        seen = self.as_(self.desk2).get(f"/api/tasks/{t['id']}/").data
        self.assertEqual((seen["may_work"], seen["may_pass"]), (False, False))
        self.assertEqual(self.act(self.desk2, t["id"], "status", status="done").status_code, 403)
        self.assertEqual(self.as_(self.desk2).patch(f"/api/tasks/{t['id']}/steps/{step}/", {"done": True}, format="json").status_code, 403)
        self.assertEqual(self.act(self.desk2, t["id"], "comments", text="I can help").status_code, 201)

    def test_finished_work_cannot_be_taken(self):
        t = self.make(self.owner, desk="reservation")["id"]
        self.act(self.owner, t, "status", status="done")
        self.assertEqual(self.act(self.desk, t, "take").status_code, 400)

    def test_a_desk_without_people_reaches_the_managers(self):
        self.make(self.desk, desk="video")
        self.assertEqual((self.told(self.owner, "task_desk"), self.told(self.it, "task_desk")), (1, 1))

    def test_a_question_reaches_the_desk_before_anyone_took_it(self):
        t = self.make(self.call, desk="reservation")["id"]
        self.act(self.call, t, "comments", text="It is urgent")
        self.assertEqual((self.told(self.desk, "task_comment"), self.told(self.desk2, "task_comment")), (1, 1))

    def test_work_of_someone_who_left_does_not_get_lost(self):
        at_desk = self.make(self.owner, desk="reservation")["id"]
        self.act(self.desk, at_desk, "take")
        direct = self.make(self.call, assignee=self.desk.pk)["id"]
        self.desk.is_active = False
        self.desk.save()
        self.assertIn(at_desk, self.ids(self.desk2))
        self.assertIn(direct, self.ids(self.call))
        self.assertEqual((self.told(self.desk2, "task_back"), self.told(self.call, "task_back")), (1, 1))

    def test_another_desk_or_person_starts_anew(self):
        t = self.make(self.owner, assignee=self.desk.pk)["id"]
        self.act(self.desk, t, "status", status="doing")
        r = self.as_(self.owner).patch(f"/api/tasks/{t}/", {"desk": "call"}, format="json").data
        self.assertEqual((r["assignee"], r["status"]), (None, "todo"))
        self.assertEqual(self.told(self.desk, "task_removed"), 1)

    def test_the_owner_is_no_desk(self):
        self.assertEqual(self.as_(self.call).post("/api/tasks/", {"title": "x", "desk": "owner"}, format="json").status_code, 400)


class TodayAndWeek(Base):
    def test_views(self):
        now = timezone.now()
        late, today, far, never = (self.make(self.call, due_at=d and d.isoformat())["id"] for d in (now - timedelta(days=2), now, now + timedelta(days=30), None))
        self.assertEqual(self.ids(self.call, view="today"), {late, today})
        self.assertEqual(self.ids(self.call, view="late") >= {late}, True)
        self.assertEqual(self.ids(self.call, view="anytime"), {never})
        self.assertEqual(self.ids(self.call, view="open"), {late, today, far, never})
        start = services.week_of(timezone.localdate(), self.company)
        self.assertIn(today, self.ids(self.call, view="week"))
        self.assertNotIn(today, self.ids(self.call, view="week", start=(start + timedelta(days=7)).isoformat()))
        self.assertEqual(self.as_(self.call).get("/api/tasks/", {"view": "week", "start": "nonsense"}).status_code, 400)

    def test_the_soonest_comes_first_and_those_without_a_time_last(self):
        c, b, a = (self.make(self.call, due_at=d, steps=["x"])["id"] for d in (None, self.soon(days=2), self.soon(days=1)))
        rows = self.as_(self.call).get("/api/tasks/").data["results"]
        self.assertEqual([t["id"] for t in rows], [a, b, c])

    def test_the_week_begins_on_sunday_in_nepal(self):
        self.assertEqual(services.week_of(datetime(2026, 12, 31).date(), self.company).isoformat(), "2026-12-27")

    def test_summary_and_dashboard(self):
        t = self.make(self.owner, assignee=self.call.pk, due_at=self.soon(minutes=-5))["id"]
        self.make(self.owner, desk="reservation", priority=3)
        self.assertEqual(self.as_(self.call).get("/api/summary/").data["late"], 1)
        board = self.as_(self.owner).get("/api/dashboard/").data
        self.assertEqual((board["totals"]["open"], board["totals"]["late"], board["totals"]["waiting"]), (2, 1, 1))
        self.assertEqual(next(p for p in board["people"] if p["id"] == self.call.pk)["late"], 1)
        self.assertEqual(next(d for d in board["desks"] if d["value"] == "reservation")["open"], 1)
        self.assertEqual(len(board["attention"]), 2)
        with self.captureOnCommitCallbacks(execute=True):
            self.as_(self.call).post(f"/api/tasks/{t}/status/", {"status": "done"}, format="json")
        self.assertEqual(self.as_(self.owner).get("/api/dashboard/").data["days"][-1]["done"], 1)
        self.assertEqual(self.as_(self.call).get("/api/dashboard/").status_code, 403)


class Repeats(Base):
    def due(self, start, repeat, country="NP"):
        self.company.country = country
        tz = ZoneInfo("Asia/Kathmandu") if country == "NP" else ZoneInfo("America/New_York")
        at = datetime(*start, 9, 30, tzinfo=tz)
        return services.next_due(at, repeat, self.company, now=at + timedelta(minutes=1)).astimezone(tz).strftime("%Y-%m-%d %H:%M")

    def test_dates(self):
        self.assertEqual(self.due((2026, 12, 31), "daily"), "2027-01-01 09:30")
        self.assertEqual(self.due((2026, 12, 31), "weekly"), "2027-01-07 09:30")
        self.assertEqual(self.due((2027, 1, 1), "weekdays"), "2027-01-03 09:30")  # Friday, free Saturday, Sunday
        self.assertEqual(self.due((2027, 1, 31), "monthly"), "2027-02-28 09:30")
        self.assertEqual(self.due((2027, 3, 13), "daily", "US"), "2027-03-14 09:30")  # clocks change that night

    def test_the_31st_comes_back_after_a_short_month(self):
        at = datetime(2027, 1, 31, 9, tzinfo=ZoneInfo("Asia/Kathmandu"))
        self.assertEqual(services.next_due(at, "monthly", self.company, now=at + timedelta(days=40)).astimezone(at.tzinfo).day, 31)

    def test_done_makes_the_next_one_once(self):
        t = self.make(self.call, title="Cash report", repeat="daily", due_at=self.soon(minutes=30), alarm_before=10, steps=["Count", "Send"])
        c = self.as_(self.call)
        for status in ("done", "todo", "done"):
            c.post(f"/api/tasks/{t['id']}/status/", {"status": status}, format="json")
        new = Task.objects.get(follows=t["id"])
        self.assertEqual(Task.objects.count(), 2)
        self.assertEqual((new.status, new.alarm, new.steps.filter(done=False).count()), ("todo", "set", 2))
        self.assertEqual(new.due_at, Task.objects.get(pk=t["id"]).due_at + timedelta(days=1))

    def test_repeat_and_alarm_need_a_time(self):
        for extra in ({"repeat": "daily"}, {"alarm_before": 0}):
            self.assertEqual(self.as_(self.call).post("/api/tasks/", {"title": "x", **extra}, format="json").status_code, 400)


class Alarms(Base):
    def rings(self, user):
        return Notification.objects.filter(user=user, kind="task_alarm").count()

    def test_rings_once_for_the_assignee_only(self):
        t = self.make(self.owner, assignee=self.call.pk, due_at=self.soon(minutes=30), alarm_before=30)["id"]
        now = timezone.now() + timedelta(minutes=1)
        self.assertEqual((services.ring(now), services.ring(now)), (1, 0))
        self.assertEqual((self.rings(self.call), self.rings(self.owner)), (1, 0))
        self.assertEqual(self.as_(self.call).get("/api/alarms/").data[0]["alarm"], "ringing")
        self.assertEqual(self.as_(self.owner).post(f"/api/tasks/{t}/stop/").status_code, 403)
        self.assertEqual(self.as_(self.call).post(f"/api/tasks/{t}/stop/").data["alarm"], "off")

    def test_a_desk_rings_for_everyone_there(self):
        self.make(self.owner, desk="reservation", due_at=self.soon(seconds=30), alarm_before=0)
        services.ring(timezone.now() + timedelta(minutes=1))
        self.assertEqual((self.rings(self.desk), self.rings(self.desk2), self.rings(self.call)), (1, 1, 0))

    def test_snooze_rings_again(self):
        t = self.make(self.call, due_at=self.soon(seconds=20), alarm_before=0)["id"]
        now = timezone.now() + timedelta(minutes=1)
        services.ring(now)
        self.assertEqual(self.as_(self.call).post(f"/api/tasks/{t}/snooze/", {"minutes": 5}, format="json").data["alarm"], "set")
        self.assertEqual(services.ring(now), 0)
        self.assertEqual(services.ring(now + timedelta(minutes=6)), 1)

    def test_nobody_is_woken_for_what_is_done_or_long_past(self):
        a = self.make(self.call, due_at=self.soon(minutes=5), alarm_before=0)["id"]
        self.as_(self.call).post(f"/api/tasks/{a}/status/", {"status": "done"}, format="json")
        self.make(self.call, due_at=self.soon(minutes=5), alarm_before=0)
        self.assertEqual(services.ring(timezone.now() + timedelta(hours=3)), 0)

    def test_gives_up_after_ten_minutes(self):
        t = self.make(self.call, due_at=self.soon(seconds=20), alarm_before=0)["id"]
        services.ring(timezone.now() + timedelta(minutes=1))
        services.ring(timezone.now() + timedelta(minutes=12))
        self.assertEqual(Task.objects.get(pk=t).alarm, "off")

    def test_a_new_time_sets_the_alarm_again(self):
        t = self.make(self.call, due_at=self.soon(seconds=20), alarm_before=0)["id"]
        services.ring(timezone.now() + timedelta(minutes=1))
        r = self.as_(self.call).patch(f"/api/tasks/{t}/", {"due_at": self.soon(hours=2)}, format="json")
        self.assertEqual(r.data["alarm"], "set")

    def test_late_is_said_once(self):
        self.make(self.owner, assignee=self.call.pk, due_at=self.soon(minutes=1))
        for _ in range(2):
            services.ring(timezone.now() + timedelta(minutes=30))
        self.assertEqual(Notification.objects.filter(kind="task_late").count(), 2)  # the assignee and the maker


class Together(Base):
    def test_comments_steps_and_history(self):
        t = self.make(self.owner, assignee=self.call.pk, steps=["One"])
        c = self.as_(self.call)
        r = c.post(f"/api/tasks/{t['id']}/comments/", {"text": "On it"}, format="json")
        self.assertEqual(r.data["comments"][0]["author_name"], "Cal")
        self.assertTrue(Notification.objects.filter(user=self.owner, kind="task_comment").exists())
        step = r.data["steps"][0]["id"]
        self.assertEqual(c.patch(f"/api/tasks/{t['id']}/steps/{step}/", {"done": True}, format="json").data["steps_done"], 1)
        c.post(f"/api/tasks/{t['id']}/steps/", {"text": "Two"}, format="json")
        r = c.post(f"/api/tasks/{t['id']}/status/", {"status": "done"}, format="json")
        self.assertEqual((r.data["steps_all"], r.data["steps_done"]), (2, 1))
        self.assertEqual([e["what"] for e in r.data["events"]], ["created", "done"])
        self.assertTrue(Notification.objects.filter(user=self.owner, kind="task_done").exists())


class Groups(Base):
    """One task for several people: each is told, each is tracked, and it is done only when all are."""

    def group(self, *people, **data):
        return self.make(self.owner, title="Read the rules", **({"people": [p.pk for p in people]} if people else {"everyone": True}), **data)

    def part(self, group, person):
        return Task.objects.get(part_of=group["id"], assignee=person)

    def status(self, user, pk, status):
        return self.as_(user).post(f"/api/tasks/{pk}/status/", {"status": status}, format="json")

    def told(self, user, kind):
        return Notification.objects.filter(user=user, kind=kind).count()

    def detail(self, group, user=None):
        return self.as_(user or self.owner).get(f"/api/tasks/{group['id']}/").data

    def test_everyone_is_told_and_has_a_part(self):
        g = self.group(steps=["One"])
        self.assertEqual((g["group"], g["parts_all"], g["parts_done"]), (True, 4, 0))
        for p in (self.it, self.desk, self.desk2, self.call):
            self.assertEqual(self.told(p, "task_new"), 1)
            self.assertEqual(self.ids(p), {self.part(g, p).pk})
        self.assertEqual((self.told(self.owner, "task_new"), self.told(self.stranger, "task_new")), (0, 0))
        self.assertEqual(self.ids(self.owner), set())
        self.assertEqual(self.ids(self.owner, scope="sent"), {g["id"]})
        self.assertEqual(self.ids(self.owner, scope="all"), {g["id"]})
        self.assertEqual(self.ids(self.owner, scope="all", assignee=self.call.pk), {self.part(g, self.call).pk})

    def test_each_person_is_tracked(self):
        g = self.group(self.desk, self.call, steps=["One"])
        mine = self.part(g, self.call).pk
        opened = self.as_(self.call).get(f"/api/tasks/{mine}/").data
        self.as_(self.call).patch(f"/api/tasks/{mine}/steps/{opened['steps'][0]['id']}/", {"done": True}, format="json")
        self.status(self.call, mine, "doing")
        rows = {p["name"]: p for p in self.detail(g)["parts"]}
        cal, resa = rows["Cal"], rows["Resa"]
        self.assertTrue(cal["seen_at"] and cal["started_at"])
        self.assertEqual((cal["status"], cal["steps_done"], cal["done_at"]), ("doing", 1, None))
        self.assertEqual((resa["status"], resa["seen_at"], resa["steps_done"]), ("todo", None, 0))
        self.assertEqual(self.detail(g)["status"], "doing")
        self.assertIn("seen", [e["what"] for e in self.detail(g)["events"]])
        self.assertIsNone(self.part(g, self.desk).seen_at)  # the owner looking is not the person looking

    def test_done_only_when_everyone_is(self):
        g = self.group(self.desk, self.call)
        self.assertEqual(self.status(self.owner, g["id"], "done").status_code, 400)
        self.status(self.desk, self.part(g, self.desk).pk, "done")
        self.assertEqual((self.detail(g)["status"], self.detail(g)["parts_done"], self.told(self.owner, "task_done"), self.told(self.owner, "task_all")), ("doing", 1, 1, 0))
        self.status(self.call, self.part(g, self.call).pk, "done")
        self.assertEqual((self.detail(g)["status"], self.told(self.owner, "task_all")), ("done", 1))
        self.status(self.call, self.part(g, self.call).pk, "todo")
        self.assertEqual((self.detail(g)["status"], self.detail(g)["done_at"]), ("doing", None))

    def test_nobody_finishes_cancels_or_changes_the_part_of_someone_else(self):
        g = self.group(self.desk, self.call)
        part = self.part(g, self.call).pk
        self.assertEqual(self.status(self.desk, part, "done").status_code, 404)
        self.assertEqual(self.status(self.owner, part, "done").status_code, 403)
        self.assertEqual(self.status(self.it, part, "done").status_code, 403)
        self.assertEqual(self.status(self.call, part, "cancelled").status_code, 400)
        self.assertEqual(self.status(self.call, g["id"], "cancelled").status_code, 404)
        for user in (self.call, self.owner):
            self.assertEqual(self.as_(user).patch(f"/api/tasks/{part}/", {"due_at": None}, format="json").status_code, 403)
            self.assertEqual(self.as_(user).delete(f"/api/tasks/{part}/").status_code, 403)
        self.assertEqual(self.as_(self.call).post(f"/api/tasks/{part}/steps/", {"text": "x"}, format="json").status_code, 403)
        self.assertEqual(self.as_(self.it).post(f"/api/tasks/{g['id']}/take/").status_code, 403)

    def test_only_managers_give_to_a_group(self):
        for body in ({"people": [self.desk.pk, self.it.pk]}, {"everyone": True}):
            self.assertEqual(self.as_(self.call).post("/api/tasks/", {"title": "x", **body}, format="json").status_code, 400)
        for body in ({"people": [self.stranger.pk]}, {"people": [self.desk.pk], "desk": "call"}, {"everyone": True, "private": True}, {"people": [self.desk.pk], "assignee": self.call.pk}):
            self.assertEqual(self.as_(self.owner).post("/api/tasks/", {"title": "x", **body}, format="json").status_code, 400, body)
        single = self.make(self.owner, assignee=self.call.pk)["id"]
        self.assertEqual(self.as_(self.owner).patch(f"/api/tasks/{single}/", {"people": [self.desk.pk]}, format="json").status_code, 400)

    def test_people_can_be_changed_and_history_stays(self):
        g = self.group(self.desk, self.call)
        c = self.as_(self.owner)
        self.assertEqual(c.patch(f"/api/tasks/{g['id']}/", {"people": []}, format="json").status_code, 400)
        r = c.patch(f"/api/tasks/{g['id']}/", {"people": [self.desk.pk, self.it.pk]}, format="json")
        self.assertEqual((r.status_code, r.data["parts_all"], len(r.data["parts"])), (200, 2, 3))
        self.assertEqual((self.told(self.call, "task_removed"), self.told(self.it, "task_new"), self.told(self.desk, "task_new")), (1, 1, 1))
        self.assertEqual(self.ids(self.call), set())
        self.assertEqual(self.status(self.call, self.part(g, self.call).pk, "done").status_code, 400)
        r = c.patch(f"/api/tasks/{g['id']}/", {"people": [self.call.pk]}, format="json")
        self.assertEqual((r.data["parts_all"], self.part(g, self.call).status), (1, "todo"))
        self.status(self.call, self.part(g, self.call).pk, "done")
        self.assertEqual(self.detail(g)["status"], "done")
        c.patch(f"/api/tasks/{g['id']}/", {"people": [self.call.pk, self.desk.pk]}, format="json")
        self.assertEqual(self.detail(g)["status"], "doing")  # someone new has it still to do

    def test_an_edit_reaches_everyone(self):
        g = self.group(self.desk, self.call, due_at=self.soon(hours=1), alarm_before=0)
        due = self.soon(hours=5)
        self.as_(self.owner).patch(f"/api/tasks/{g['id']}/", {"title": "Read the new rules", "due_at": due}, format="json")
        for p in (self.desk, self.call):
            part = self.part(g, p)
            self.assertEqual((part.title, part.due_at.isoformat(), part.alarm, self.told(p, "task_changed")), ("Read the new rules", due, "set", 1))

    def test_everyone_has_an_alarm_of_their_own(self):
        g = self.group(self.desk, self.call, due_at=self.soon(seconds=20), alarm_before=0)
        now = timezone.now() + timedelta(minutes=1)
        self.assertEqual(services.ring(now), 2)
        self.assertEqual(self.told(self.owner, "task_alarm"), 0)
        self.as_(self.call).post(f"/api/tasks/{self.part(g, self.call).pk}/stop/")
        self.assertEqual((self.part(g, self.call).alarm, self.part(g, self.desk).alarm), ("off", "ringing"))

    def test_late_is_said_to_each_and_once_to_the_owner(self):
        self.group(self.desk, self.call, due_at=self.soon(minutes=1))
        services.ring(timezone.now() + timedelta(minutes=30))
        self.assertEqual([self.told(p, "task_late") for p in (self.desk, self.call, self.owner)], [1, 1, 1])

    def test_who_leaves_does_not_hold_up_the_rest(self):
        g = self.group(self.desk, self.call)
        self.status(self.desk, self.part(g, self.desk).pk, "done")
        self.assertEqual(self.as_(self.owner).patch(f"/api/people/{self.call.pk}/", {"is_active": False}, format="json").status_code, 200)
        self.assertEqual((self.detail(g)["status"], self.detail(g)["parts_all"]), ("done", 1))

    def test_who_joins_gets_the_open_tasks_for_all_staff(self):
        g, some = self.group(), self.group(self.desk, self.call)
        new = self.person("Newa", R.STAFF)
        self.assertTrue(Task.objects.filter(part_of=g["id"], assignee=new).exists())
        self.assertFalse(Task.objects.filter(part_of=some["id"], assignee=new).exists())
        self.assertEqual(self.told(new, "task_new"), 1)

    def test_the_next_round_does_not_wait_for_one_person(self):
        g = self.group(self.desk, self.call, repeat="daily", due_at=self.soon(minutes=5))
        self.status(self.desk, self.part(g, self.desk).pk, "done")
        for _ in range(2):
            services.ring(timezone.now() + timedelta(minutes=10))
        new = Task.objects.get(follows=g["id"])
        self.assertEqual((new.group, services.inside(new).count(), Task.objects.filter(group=True).count()), (True, 2, 2))
        self.assertEqual(Task.objects.get(pk=g["id"]).status, "doing")

    def test_cancel_and_bring_back(self):
        g = self.group(self.desk, self.call)
        self.status(self.desk, self.part(g, self.desk).pk, "done")
        self.status(self.owner, g["id"], "cancelled")
        self.assertEqual((self.part(g, self.desk).status, self.part(g, self.call).status), ("done", "cancelled"))
        self.assertEqual(self.status(self.call, self.part(g, self.call).pk, "todo").status_code, 400)
        self.assertEqual(self.status(self.owner, g["id"], "todo").data["status"], "doing")
        self.assertEqual(self.part(g, self.call).status, "todo")

    def test_the_group_talks_in_one_place(self):
        g = self.group(self.desk, self.call)
        self.as_(self.owner).post(f"/api/tasks/{g['id']}/comments/", {"text": "By tonight please"}, format="json")
        self.assertEqual((self.told(self.desk, "task_comment"), self.told(self.call, "task_comment")), (1, 1))
        self.assertEqual(Notification.objects.get(user=self.call, kind="task_comment").params["task"], self.part(g, self.call).pk)
        r = self.as_(self.call).post(f"/api/tasks/{self.part(g, self.call).pk}/comments/", {"text": "Yes"}, format="json")
        self.assertEqual([c["text"] for c in r.data["comments"]], ["By tonight please", "Yes"])
        self.assertEqual((self.told(self.owner, "task_comment"), self.told(self.desk, "task_comment")), (1, 1))

    def test_numbers_count_a_group_once(self):
        g = self.group(due_at=self.soon(hours=1))
        board = self.as_(self.owner).get("/api/dashboard/").data
        self.assertEqual((board["totals"]["open"], board["totals"]["waiting"]), (1, 0))
        self.assertEqual(next(p for p in board["people"] if p["id"] == self.call.pk)["open"], 1)
        self.assertEqual(self.as_(self.call).get("/api/summary/").data["open"], 1)
        self.assertEqual(self.as_(self.owner).delete(f"/api/tasks/{g['id']}/").status_code, 204)
        self.assertEqual(Task.objects.count(), 0)

    def test_a_single_task_is_tracked_too(self):
        t = self.make(self.owner, assignee=self.call.pk)["id"]
        self.assertIsNone(self.as_(self.owner).get(f"/api/tasks/{t}/").data["seen_at"])
        self.as_(self.call).get(f"/api/tasks/{t}/")
        self.assertIsNotNone(self.as_(self.owner).get(f"/api/tasks/{t}/").data["seen_at"])
        self.assertEqual(self.status(self.call, t, "cancelled").status_code, 403)
        self.assertIsNone(self.as_(self.owner).patch(f"/api/tasks/{t}/", {"assignee": self.desk.pk}, format="json").data["seen_at"])


class Assistant(Base):
    """The API is mocked. Checks the request we send and how the response is handled."""

    def answered(self, shape, **values):
        return patch("work.ai.ask", return_value=shape.model_construct(**values))

    def draft(self, user, **change):
        from .ai import Draft

        base = {"title": "Call the airline", "notes": "", "steps": [" One ", ""], "priority": "high", "due": "2027-01-31T17:00", "has_time": True, "who": "me", "people": [], "desk": None}
        with self.answered(Draft, **base | change):
            r = self.as_(user).post("/api/ai/task/", {"text": "call airline 5pm"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        return r.data

    def test_a_draft_is_checked_and_nothing_is_saved(self):
        d = self.draft(self.owner, who="people", people=[self.call.pk, self.stranger.pk, 99999])
        self.assertEqual((d["people"], d["steps"], d["priority"], d["alarm_before"]), ([self.call.pk], ["One"], 2, 0))
        self.assertEqual(d["due_at"].isoformat(), "2027-01-31T17:00:00+05:45")
        self.assertEqual(self.draft(self.owner, due="soon")["due_at"], None)
        self.assertEqual(self.draft(self.owner, who="desk", desk="kitchen")["desk"], "")
        self.assertEqual(Task.objects.count(), 0)

    def test_staff_get_no_group_from_it(self):
        self.assertFalse(self.draft(self.call, who="all_staff")["everyone"])
        self.assertEqual(self.draft(self.call, who="people", people=[self.desk.pk, self.it.pk])["people"], [])

    def test_the_day_is_for_managers_and_holds_nothing_private(self):
        from .ai import Summary

        self.make(self.call, title="My secret", private=True)
        self.make(self.owner, title="Open work", assignee=self.call.pk)
        self.assertEqual(self.as_(self.call).post("/api/ai/day/").status_code, 403)
        with self.answered(Summary, headline="Calm", points=["One open"], next=[]) as asked:
            self.assertEqual(self.as_(self.owner).post("/api/ai/day/").data["headline"], "Calm")
        sent = str(asked.call_args)
        self.assertIn("Open work", sent)
        self.assertNotIn("My secret", sent)
        self.assertNotIn(self.call.phone, sent)

    def test_without_a_key_it_says_so(self):
        with patch("work.ai.ready", return_value=False):
            self.assertEqual(self.as_(self.call).get("/api/ai/").data, {"on": False, "set_up": False, "voice": False, "photo": False})
            self.assertEqual(self.as_(self.call).post("/api/ai/steps/", {"title": "x"}, format="json").status_code, 503)

    def test_a_question_is_answered_from_what_the_person_may_see(self):
        from .ai import Answer

        own, other = self.make(self.owner, title="Call the airline", assignee=self.call.pk)["id"], self.make(self.owner, title="Salary list", assignee=self.it.pk)["id"]
        self.make(self.call, title="My secret", private=True)
        with self.answered(Answer, text=" Call the airline. ", tasks=[own, other, own, 99999]) as asked:
            r = self.as_(self.call).post("/api/ai/ask/", {"text": "What first?", "before": ["Hi", "Hello"]}, format="json")
        self.assertEqual(r.data, {"text": "Call the airline.", "tasks": [{"id": own, "title": "Call the airline"}]})
        sent = str(asked.call_args)
        self.assertNotIn("Salary list", sent)
        self.assertNotIn("My secret", sent)
        self.assertNotIn(self.stranger.name, sent)

    def test_an_email_in_short_and_a_better_text(self):
        from .ai import Brief, Reply

        with self.answered(Brief, about="Wants a refund", points=["PNR ABC123", " "], answer_needed=True):
            r = self.as_(self.call).post("/api/ai/mail/", {"text": "Dear sir", "subject": "Refund"}, format="json")
        self.assertEqual(r.data, {"about": "Wants a refund", "points": ["PNR ABC123"], "answer_needed": True})
        with self.answered(Reply, text=" I am coming. "):
            self.assertEqual(self.as_(self.call).post("/api/ai/write/", {"text": "i coming", "way": "correct"}, format="json").data, {"text": "I am coming."})
        self.assertEqual(self.as_(self.call).post("/api/ai/write/", {"text": "x", "way": "rude"}, format="json").status_code, 400)

    def test_a_new_email_from_a_few_words(self):
        from .ai import Letter

        with self.answered(Letter, subject="Visa\npapers", text=" Dear guest "):
            r = self.as_(self.call).post("/api/ai/reply/", {"text": "", "wish": "ask for the visa papers"}, format="json")
        self.assertEqual(r.data, {"subject": "Visa papers", "text": "Dear guest"})
        self.assertEqual(self.as_(self.call).post("/api/ai/reply/", {"text": ""}, format="json").status_code, 400)

    def test_a_photo_becomes_a_draft(self):
        from .ai import Draft

        send = lambda data: self.as_(self.call).post("/api/ai/photo/", data, content_type="application/octet-stream")
        with self.answered(Draft, title="Check the ticket", notes="PNR ABC123", steps=[], priority="normal", due=None, has_time=False, who="me", people=[], desk=None) as asked:
            self.assertEqual(send(b"\xff\xd8\xff photo").data["title"], "Check the ticket")
        self.assertEqual(asked.call_args.kwargs["photo"], ("image/jpeg", b"\xff\xd8\xff photo"))
        self.assertEqual((send(b"<svg>").status_code, send(b"").status_code, send(b"\xff\xd8\xff" + b"x" * 3_000_000).status_code), (415, 413, 413))
        self.assertEqual(Task.objects.count(), 0)

    def test_speech_becomes_text(self):
        send = lambda data, more="": self.as_(self.call).post(f"/api/ai/voice/{more}", data, content_type="application/octet-stream")
        with patch("work.ai.hear", return_value="Call the hotel") as heard:
            self.assertEqual(send(b"OggS sound").data, {"text": "Call the hotel"})
            self.assertEqual(heard.call_args.args[1], "")
            send(b"OggS sound", "?task=1")
        self.assertIn(self.owner.name, heard.call_args.args[1])
        self.assertNotIn(self.stranger.name, heard.call_args.args[1])
        self.assertEqual(send(b"MZ program").status_code, 415)

    def test_the_owner_can_switch_it_off(self):
        with self.settings(AI_KEY="k"):
            self.assertTrue(self.as_(self.call).get("/api/ai/").data["on"])
            self.assertEqual(self.as_(self.call).patch("/api/company/", {"assistant": False}, format="json").status_code, 403)
            self.assertEqual(self.as_(self.owner).patch("/api/company/", {"assistant": False}, format="json").status_code, 200)
            self.assertEqual(self.as_(self.call).get("/api/ai/").data, {"on": False, "set_up": True, "voice": False, "photo": False})
            self.assertEqual(self.as_(self.call).post("/api/ai/ask/", {"text": "x"}, format="json").status_code, 503)


class AssistantService(SimpleTestCase):
    """What is sent to the AI service, and what happens when it fails."""

    def setUp(self):
        cache.clear()
        on = self.settings(AI_KEY="secret", AI_URL="https://ai.example/v1", AI_MODELS=["openai/gpt-oss-120b", "small"])
        on.enable()
        self.addCleanup(on.disable)

    def run_with(self, *answers, keep=0):
        from . import ai

        self.sent = []

        def service(wish, timeout):
            self.sent.append(wish)
            answer = answers[len(self.sent) - 1]
            if isinstance(answer, int):
                raise HTTPError(wish.full_url, answer, "", {}, io.BytesIO(b"{}"))
            if isinstance(answer, Exception):
                raise answer
            return io.BytesIO(json.dumps({"choices": [answer]}).encode())

        with patch("work.ai.urllib.request.urlopen", service):
            return ai.ask(ai.Steps, "Give steps", {"title": "टिकट"}, keep=keep).steps

    @staticmethod
    def good(*steps):
        return {"finish_reason": "stop", "message": {"content": json.dumps({"steps": steps})}}

    def test_the_request(self):
        self.assertEqual(self.run_with(self.good("One")), ["One"])
        body, wish = json.loads(self.sent[0].data), self.sent[0]
        self.assertEqual((wish.full_url, wish.headers["Authorization"]), ("https://ai.example/v1/chat/completions", "Bearer secret"))
        schema = body["response_format"]["json_schema"]
        self.assertEqual((body["model"], schema["strict"], schema["schema"]["additionalProperties"]), ("openai/gpt-oss-120b", True, False))
        self.assertIn("टिकट", body["messages"][1]["content"])

    def test_every_answer_format_is_strict(self):
        from . import ai

        for shape in (ai.Draft, ai.Steps, ai.Reply, ai.Letter, ai.Answer, ai.Brief, ai.Summary):
            schema = shape.model_json_schema()
            self.assertEqual((schema["additionalProperties"], set(schema["required"])), (False, set(schema["properties"])))

    def test_the_next_model_takes_over(self):
        cut = {"finish_reason": "length", "message": {"content": "{"}}
        for bad in (429, 500, TimeoutError(), cut, {"finish_reason": "stop", "message": {"content": "no"}}):
            with self.subTest(str(bad)), self.assertLogs("work.ai", "WARNING"):
                self.assertEqual(self.run_with(bad, self.good("Two")), ["Two"])
                self.assertEqual(json.loads(self.sent[1].data)["model"], "small")

    def test_clear_words_when_nothing_works(self):
        from .ai import Unavailable

        for answers, words, asked in (((429, 429), "free limit", 2), ((401,), "key", 1), ((413, 413), "too long", 2), ((OSError(), OSError()), "reached", 2)):
            with self.subTest(words), self.assertLogs("work.ai", "WARNING") as logs, self.assertRaisesRegex(Unavailable, words):
                self.run_with(*answers)
            self.assertEqual(len(self.sent), asked)
            self.assertNotIn("secret", str(logs.output))

    def test_the_same_email_is_read_once(self):
        self.run_with(self.good("One"), keep=60)
        self.assertEqual(self.run_with(keep=60), ["One"])
        self.assertEqual(self.sent, [])

    def test_a_photo_goes_to_the_model_that_sees(self):
        from . import ai

        with self.settings(AI_PHOTO_MODELS=["qwen/qwen3.8-27b"]), patch("work.ai.send", return_value={"choices": [self.good("One")]}) as sent:
            self.assertEqual(ai.ask(ai.Steps, "Look", {}, photo=("image/png", b"abc")).steps, ["One"])
        body = json.loads(sent.call_args.args[1])
        self.assertEqual((body["model"], body["reasoning_effort"], body["response_format"]["json_schema"]["strict"]), ("qwen/qwen3.8-27b", "none", False))
        self.assertEqual(body["messages"][1]["content"][1]["image_url"]["url"], "data:image/png;base64,YWJj")

    def hear(self, *answers):
        from . import ai

        with self.settings(AI_VOICE_MODELS=["whisper-large-v3", "turbo"]), patch("work.ai.urllib.request.urlopen", side_effect=[a if isinstance(a, Exception) else io.BytesIO(json.dumps(a).encode()) for a in answers]) as sent:
            self.sent = sent
            return ai.hear(b"OggS\x00sound", "Ramesh")

    def test_speech(self):
        said = {"text": "x", "segments": [{"text": " होटलमा ", "no_speech_prob": 0.01}, {"text": " Thank you.", "no_speech_prob": 0.97}]}
        self.assertEqual(self.hear(said), "होटलमा")
        wish = self.sent.call_args.args[0]
        self.assertEqual(wish.full_url, "https://ai.example/v1/audio/transcriptions")
        for part in (b'name="model"\r\n\r\nwhisper-large-v3\r\n', b'filename="speech.ogg"', b"OggS\x00sound\r\n--", b"Ramesh"):
            self.assertIn(part, wish.data)
        with self.assertLogs("work.ai", "WARNING"):
            self.assertEqual(self.hear(HTTPError("x", 429, "", {}, io.BytesIO(b"")), {"text": "Hello"}), "Hello")

    def test_silence(self):
        from .ai import Unavailable

        for answer in ({"text": "Thank you.", "segments": [{"text": "Thank you.", "no_speech_prob": 0.9}]}, {"text": " "}):
            with self.assertRaisesRegex(Unavailable, "Nothing was heard"):
                self.hear(answer)
