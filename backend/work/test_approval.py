"""Approval of finished work and files on tasks."""
from datetime import timedelta
from unittest.mock import patch

from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import Notification

from .models import Task, TaskFile
from .tests import Base

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


class Help(Base):
    def act(self, user, task, path, **body):
        return self.as_(user).post(f"/api/tasks/{task}/{path}/", body, format="json")

    def status(self, user, task, status):
        return self.act(user, task, "status", status=status)

    def state(self, task):
        return Task.objects.get(pk=task).status

    def told(self, user, kind):
        return Notification.objects.filter(user=user, kind=kind).count()

    def given(self, **data):
        """A task from the owner to Resa that needs approval."""
        return self.make(self.owner, **{"assignee": self.desk.pk, "approval": True, **data})["id"]


class Approval(Help):
    def test_done_waits_until_it_is_accepted(self):
        t = self.given()
        r = self.status(self.desk, t, "done")
        self.assertEqual((r.data["status"], r.data["done_at"], r.data["may_approve"]), ("review", None, False))
        self.assertEqual((self.told(self.owner, "task_review"), self.told(self.owner, "task_done"), self.told(self.owner, "task_changed")), (1, 0, 0))
        r = self.act(self.owner, t, "review", accept=True)
        self.assertEqual(r.data["status"], "done")
        self.assertIsNotNone(r.data["done_at"])
        self.assertEqual(self.told(self.desk, "task_ok"), 1)

    def test_without_approval_nothing_changes(self):
        t = self.make(self.owner, assignee=self.desk.pk)["id"]
        self.assertEqual(self.status(self.desk, t, "done").data["status"], "done")
        self.assertEqual(self.told(self.owner, "task_done"), 1)

    def test_sent_back_with_a_reason(self):
        t = self.given()
        self.status(self.desk, t, "done")
        self.assertEqual(self.act(self.owner, t, "review", accept=False).status_code, 400)
        self.assertEqual(self.act(self.owner, t, "review", accept=False, reason="  ").status_code, 400)
        self.assertEqual(self.state(t), "review")
        r = self.act(self.owner, t, "review", accept=False, reason="The ticket is missing.")
        self.assertEqual((r.data["status"], r.data["sent_back"]), ("doing", "The ticket is missing."))
        self.assertEqual(Notification.objects.get(user=self.desk, kind="task_return").params["text"], "The ticket is missing.")
        self.assertEqual(self.status(self.desk, t, "done").data["sent_back"], "")

    def test_only_the_maker_and_managers_approve(self):
        t = self.make(self.call, assignee=self.desk.pk, approval=True)["id"]
        self.status(self.desk, t, "done")
        self.assertEqual(self.act(self.desk, t, "review", accept=True).status_code, 403)
        self.assertEqual(self.act(self.desk2, t, "review", accept=True).status_code, 404)
        self.assertEqual(self.act(self.stranger, t, "review", accept=True).status_code, 404)
        self.assertEqual(self.act(self.call, t, "review", accept=True).data["status"], "done")

    def test_a_manager_does_not_approve_their_own_work(self):
        t = self.given(assignee=self.it.pk)
        self.assertEqual(self.status(self.it, t, "done").data["status"], "review")
        self.assertEqual(self.act(self.it, t, "review", accept=True).status_code, 403)
        self.assertEqual(self.as_(self.it).patch(f"/api/tasks/{t}/", {"approval": False}, format="json").status_code, 400)
        self.assertNotIn(t, self.ids(self.it, view="review"))
        self.assertEqual(self.act(self.owner, t, "review", accept=True).status_code, 200)

    def test_a_manager_who_takes_desk_work_needs_approval_too(self):
        t = self.make(self.owner, desk="it_manager", approval=True)["id"]
        r = self.status(self.it, t, "done")
        self.assertEqual((r.data["status"], r.data["assignee"]), ("review", self.it.pk))

    def test_the_owner_needs_no_approval(self):
        t = self.make(self.it, assignee=self.owner.pk, approval=True)["id"]
        self.assertEqual(self.status(self.owner, t, "done").data["status"], "done")

    def test_the_status_is_no_way_around_it(self):
        t = self.given()
        self.assertEqual(self.status(self.desk, t, "review").status_code, 400)
        self.assertEqual(self.as_(self.desk).patch(f"/api/tasks/{t}/", {"approval": False}, format="json").status_code, 403)
        self.status(self.desk, t, "done")
        self.assertEqual(self.status(self.desk, t, "done").data["status"], "review")
        self.assertEqual(self.status(self.owner, t, "todo").status_code, 400)
        self.assertEqual(self.status(self.owner, t, "done").data["status"], "done")
        self.assertEqual(self.told(self.desk, "task_ok"), 1)
        self.assertEqual(self.status(self.desk, t, "todo").status_code, 403)

    def test_taken_back_before_the_answer(self):
        t = self.given()
        self.status(self.desk, t, "done")
        self.assertEqual(self.status(self.desk, t, "doing").data["status"], "doing")
        self.assertEqual(self.act(self.owner, t, "review", accept=True).status_code, 409)

    def test_accepted_work_can_still_be_sent_back(self):
        t = self.given()
        self.status(self.desk, t, "done")
        self.act(self.owner, t, "review", accept=True)
        self.assertEqual(self.act(self.owner, t, "review", accept=False, reason="Wrong date").data["status"], "doing")

    def test_waiting_work_is_not_late_and_rings_no_alarm(self):
        t = self.given(due_at=self.soon(hours=1), alarm_before=10)
        self.status(self.desk, t, "done")
        Task.objects.filter(pk=t).update(due_at=timezone.now() - timedelta(hours=1))
        self.assertEqual(Task.objects.get(pk=t).alarm, "off")
        self.assertEqual(self.ids(self.desk, view="late"), set())
        self.assertIn(t, self.ids(self.desk, view="open"))
        self.assertIn(t, self.ids(self.desk, view="today"))

    def test_lists_and_numbers(self):
        t = self.given()
        self.status(self.desk, t, "done")
        self.assertEqual(self.ids(self.owner, view="review"), {t})
        self.assertEqual(self.ids(self.desk, view="review"), set())
        self.assertEqual(self.as_(self.owner).get("/api/summary/").data["review"], 1)
        self.assertEqual(self.as_(self.owner).get("/api/dashboard/").data["totals"]["review"], 1)
        self.assertEqual(self.as_(self.desk).get("/api/summary/").data["review"], 0)

    def test_the_next_round_does_not_wait(self):
        t = self.given(due_at=self.soon(hours=1), repeat="daily")
        self.status(self.desk, t, "done")
        new = Task.objects.get(follows=t)
        self.assertTrue(new.approval)
        self.act(self.owner, t, "review", accept=True)
        self.assertEqual(Task.objects.filter(title="A task").count(), 2)

    def test_group(self):
        g = self.make(self.owner, people=[self.desk.pk, self.it.pk], approval=True)["id"]
        a, b = (Task.objects.get(part_of=g, assignee=u).pk for u in (self.desk, self.it))
        self.status(self.desk, a, "done")
        self.assertEqual((self.state(a), self.state(g)), ("review", "doing"))
        self.status(self.it, b, "done")
        self.assertEqual(self.state(g), "review")
        self.assertEqual(self.ids(self.owner, view="review"), {a, b})
        self.assertEqual(self.ids(self.it, view="review"), {a})
        self.assertEqual(self.as_(self.it).patch(f"/api/tasks/{g}/", {"approval": False}, format="json").status_code, 400)
        self.assertEqual(self.act(self.it, b, "review", accept=True).status_code, 403)
        self.act(self.owner, a, "review", accept=True)
        self.act(self.owner, b, "review", accept=False, reason="Only half")
        self.assertEqual((self.state(a), self.state(b), self.state(g)), ("done", "doing", "doing"))
        # What was missing is between the two, the group only sees that it was sent back.
        events = self.as_(self.owner).get(f"/api/tasks/{g}/").data["events"]
        self.assertNotIn("Only half", str(events))
        self.status(self.it, b, "done")
        self.act(self.owner, b, "review", accept=True)
        self.assertEqual((self.state(g), self.told(self.owner, "task_all")), ("done", 1))

    def test_someone_who_left(self):
        t = self.given()
        self.status(self.desk, t, "done")
        self.desk.is_active = False
        self.desk.save()
        self.assertEqual(self.act(self.owner, t, "review", accept=False, reason="x").status_code, 400)
        r = self.as_(self.owner).patch(f"/api/tasks/{t}/", {"assignee": self.desk2.pk}, format="json")
        self.assertEqual(r.data["status"], "todo")

    def test_the_managers_hear_of_it_when_the_maker_left(self):
        t = self.make(self.call, assignee=self.desk.pk, approval=True)["id"]
        self.call.is_active = False
        self.call.save()
        self.status(self.desk, t, "done")
        self.assertEqual((self.told(self.owner, "task_review"), self.told(self.it, "task_review")), (1, 1))

    def test_private_work_has_no_approval(self):
        r = self.as_(self.call).post("/api/tasks/", {"title": "x", "private": True, "approval": True}, format="json")
        self.assertEqual(r.status_code, 400)


class Files(Help):
    def send(self, user, task, data=b"%PDF-1.7 x", name="ticket.pdf"):
        return self.as_(user).post(f"/api/tasks/{task}/files/?name={name}", data, content_type="application/octet-stream")

    def link(self, user, task, file):
        return self.as_(user).get(f"/api/tasks/{task}/files/{file}/")

    def test_add_read_and_remove(self):
        t = self.make(self.owner, assignee=self.desk.pk)["id"]
        r = self.send(self.desk, t)
        self.assertEqual(r.status_code, 201, r.data)
        f = r.data["files"][0]
        self.assertEqual((f["name"], f["size"], f["photo"], f["by_name"]), ("ticket.pdf", 10, False, "Resa"))
        got = APIClient().get(self.link(self.owner, t, f["id"]).data["path"])
        self.assertEqual(got.content, b"%PDF-1.7 x")
        self.assertIn("attachment", got["Content-Disposition"])
        self.assertEqual(got["Content-Type"], "application/octet-stream")
        self.assertEqual(self.as_(self.owner).get("/api/tasks/?scope=all").data["results"][0]["files_all"], 1)
        self.assertEqual(self.as_(self.desk).delete(f"/api/tasks/{t}/files/{f['id']}/").data["files"], [])
        self.assertFalse(TaskFile.objects.exists())

    def test_a_page_is_never_shown_as_a_page(self):
        t = self.make(self.owner)["id"]
        f = self.send(self.owner, t, b"<html><script>1</script>", "photo.png").data["files"][0]
        got = APIClient().get(self.link(self.owner, t, f["id"]).data["path"])
        self.assertIn("attachment", got["Content-Disposition"])
        self.assertEqual(got["X-Content-Type-Options"], "nosniff")

    def test_a_photo_is_shown(self):
        t = self.make(self.owner)["id"]
        f = self.send(self.owner, t, PNG, "a.png").data["files"][0]
        got = APIClient().get(self.link(self.owner, t, f["id"]).data["path"])
        self.assertTrue(f["photo"])
        self.assertEqual((got["Content-Type"], got["Content-Disposition"][:6]), ("image/png", "inline"))

    def test_only_who_sees_the_task(self):
        t = self.make(self.owner, assignee=self.desk.pk)["id"]
        f = self.send(self.desk, t).data["files"][0]["id"]
        other = self.make(self.desk2)["id"]
        for user in (self.desk2, self.stranger):
            self.assertEqual(self.send(user, t).status_code, 404)
            self.assertEqual(self.link(user, t, f).status_code, 404)
        self.assertEqual(self.link(self.desk2, other, f).status_code, 404)
        self.assertEqual(APIClient().get("/api/task-files/wrong/").status_code, 404)
        self.assertEqual(APIClient().get(f"/api/tasks/{t}/files/{f}/").status_code, 401)

    def test_a_link_stops_working(self):
        t = self.make(self.owner)["id"]
        path = self.link(self.owner, t, self.send(self.owner, t).data["files"][0]["id"]).data["path"]
        with patch("work.files.LINK_SECONDS", -1):
            self.assertEqual(APIClient().get(path).status_code, 404)

    def test_who_removes(self):
        t = self.make(self.owner, assignee=self.desk.pk, approval=True)["id"]
        mine, theirs = self.send(self.desk, t).data["files"][0]["id"], self.send(self.owner, t).data["files"][1]["id"]
        self.assertEqual(self.as_(self.desk).delete(f"/api/tasks/{t}/files/{theirs}/").status_code, 403)
        self.status(self.desk, t, "done")
        self.act(self.owner, t, "review", accept=True)
        self.assertEqual(self.as_(self.desk).delete(f"/api/tasks/{t}/files/{mine}/").status_code, 403)  # accepted with it
        self.assertEqual(self.as_(self.owner).delete(f"/api/tasks/{t}/files/{mine}/").status_code, 200)

    def test_a_group_shares_its_files(self):
        g = self.make(self.owner, people=[self.desk.pk, self.call.pk])["id"]
        a, b = (Task.objects.get(part_of=g, assignee=u).pk for u in (self.desk, self.call))
        f = self.send(self.owner, g).data["files"][0]["id"]
        self.assertEqual(self.as_(self.desk).get(f"/api/tasks/{a}/").data["files"][0]["id"], f)
        self.assertEqual(self.link(self.call, b, f).status_code, 200)
        self.assertEqual(len(self.send(self.desk, a).data["files"]), 2)
        self.assertEqual(self.as_(self.owner).get(f"/api/tasks/{g}/").data["files"][1]["by_name"], "Resa")

    def test_notifications(self):
        t = self.make(self.owner, assignee=self.desk.pk)["id"]
        self.send(self.owner, t)
        self.assertEqual(self.told(self.desk, "task_file"), 0)  # came with the new task
        self.send(self.desk, t)
        self.assertEqual(self.told(self.owner, "task_file"), 1)
        Task.objects.filter(pk=t).update(created_at=timezone.now() - timedelta(hours=1))
        self.send(self.owner, t)
        self.assertEqual(self.told(self.desk, "task_file"), 1)

    @override_settings(MAX_TASK_FILE_MB=1)
    def test_limits(self):
        t = self.make(self.owner)["id"]
        self.assertEqual(self.send(self.owner, t, b"0" * 1_000_001).status_code, 413)
        self.assertEqual(self.send(self.owner, t, b"").status_code, 400)
        with patch("work.files.MOST", 1):
            self.assertEqual(self.send(self.owner, t).status_code, 201)
            self.assertEqual(self.send(self.owner, t).status_code, 400)

    def test_names_are_cleaned(self):
        t = self.make(self.owner)["id"]
        self.assertEqual(self.send(self.owner, t, name="../../a%0Ab.pdf").data["files"][0]["name"], ".._.._a_b.pdf")
        self.assertEqual(self.send(self.owner, t, PNG, name="").data["files"][1]["name"], "photo.png")

    def test_the_list_does_not_load_the_data(self):
        t = self.make(self.owner)["id"]
        self.send(self.owner, t)
        with CaptureQueriesContext(connection) as seen:
            self.as_(self.owner).get(f"/api/tasks/{t}/")
        self.assertFalse([q for q in seen if '"work_taskfile"."data"' in q["sql"]])
