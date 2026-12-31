from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from core.models import Company, Invitation, Notification, User

from .models import Task

R = User.Role


class PanelTests(TestCase):
    def setUp(self):
        self.company = Company.objects.create(name="Office", country="NP")
        self.me = User.objects.create_superuser("9810000000", "a-long-secret-1", name="Boss")
        self.a, self.b = (User.objects.create_user(f"981000000{i}", "a-long-secret-1", name=n, role=R.CALL, company=self.company) for i, n in ((1, "Asha"), (2, "Bina")))
        self.client.force_login(self.me)

    def form(self, **by):
        return {"title": "Read the rules", "notes": "", "priority": 1, "repeat": "none", "due_at_0": "", "due_at_1": "", "alarm_before": "", "send_to": "everyone", "desk": "", "checklist": "One\nTwo", **by}

    def send(self, **by):
        r = self.client.post("/admin/work/task/add/", self.form(**by))
        self.assertEqual(r.status_code, 302, getattr(r, "context", None) and r.context["errors"])
        return Task.objects.filter(part_of=None).latest("id")

    def test_the_new_administrator_also_opens_the_portal(self):
        self.assertEqual((self.me.company, self.me.role), (self.company, R.OWNER))
        Company.objects.create(name="Second")
        self.assertIsNone(User.objects.create_superuser("other", password="a-long-secret-1", name="Other").company)

    def test_every_page_opens(self):
        task = self.send()
        pages = ["", "work/task/", "work/task/add/", f"work/task/{task.pk}/change/", "work/event/", "core/user/", "core/user/add/", f"core/user/{self.a.pk}/change/", "core/invitation/", "core/invitation/add/",
                 "core/company/", f"core/company/{self.company.pk}/change/", "core/call/", "inbox/mailaccount/", "admin/logentry/"]
        for page in pages:
            with self.subTest(page):
                self.assertEqual(self.client.get(f"/admin/{page}").status_code, 200)

    def test_a_task_for_all_staff_reaches_everyone(self):
        task = self.send()
        self.assertEqual(set(task.parts.values_list("assignee__name", flat=True)), {"Asha", "Bina"})
        self.assertEqual(task.parts.first().steps.count(), 2)
        self.assertEqual(Notification.objects.filter(kind="task_new", user__in=[self.a, self.b]).count(), 2)
        # The people change: one is taken off, and told.
        page = self.client.get(f"/admin/work/task/{task.pk}/change/")
        hidden = {f.management_form.add_prefix(k): v for s in page.context["inline_admin_formsets"] for f in [s.formset] for k, v in f.management_form.initial.items()}
        data = {**hidden, **self.form(send_to="people", people=[self.a.pk], title="Read the new rules"), "_save": "1"}
        self.assertEqual(self.client.post(f"/admin/work/task/{task.pk}/change/", data).status_code, 302)
        self.assertTrue(task.parts.get(assignee=self.b).removed)
        self.assertEqual(task.parts.get(assignee=self.a).title, "Read the new rules")
        self.assertTrue(Notification.objects.filter(kind="task_removed", user=self.b).exists())

    def test_one_person_or_a_desk(self):
        one = self.send(send_to="people", people=[self.a.pk])
        self.assertEqual((one.group, one.assignee), (False, self.a))
        desk = self.send(send_to="desk", desk="call")
        self.assertEqual((desk.assignee, desk.desk), (None, "call"))
        for wrong in ({"send_to": "people"}, {"send_to": "desk"}, {"alarm_before": 5}, {"repeat": "daily"}):
            with self.subTest(wrong):
                self.assertEqual(self.client.post("/admin/work/task/add/", self.form(**wrong)).status_code, 200)

    def test_actions_keep_the_rules(self):
        group, one = self.send(), self.send(send_to="people", people=[self.a.pk])
        run = lambda action, *tasks: self.client.post("/admin/work/task/", {"action": action, "_selected_action": [t.pk for t in tasks]})
        run("finish", group, one)
        group.refresh_from_db()
        one.refresh_from_db()
        self.assertEqual((group.status, one.status), ("todo", "done"))
        run("cancel", group)
        self.assertEqual(set(group.parts.values_list("status", flat=True)), {"cancelled"})
        run("bring_back", group)
        self.assertEqual(set(group.parts.values_list("status", flat=True)), {"todo"})

    def test_private_tasks_stay_private(self):
        secret = Task.objects.create(company=self.company, title="Surprise party", created_by=self.a, assignee=self.a, private=True)
        for page in ("", "work/task/", "work/event/"):
            self.assertNotContains(self.client.get(f"/admin/{page}"), "Surprise party")
        self.assertNotEqual(self.client.get(f"/admin/work/task/{secret.pk}/change/").status_code, 200)

    def test_tables_do_not_run_formulas(self):
        task = self.send(title="=1+1")
        r = self.client.post("/admin/work/task/", {"action": "export", "_selected_action": [task.pk]})
        self.assertIn("'=1+1", r.content.decode("utf-8-sig"))

    def test_accounts(self):
        self.send()
        run = lambda action, *people: self.client.post("/admin/core/user/", {"action": action, "_selected_action": [p.pk for p in people]})
        run("close_accounts", self.a, self.me)
        self.a.refresh_from_db()
        self.me.refresh_from_db()
        self.assertEqual((self.a.is_active, self.me.is_active), (False, True))
        self.assertTrue(Task.objects.get(assignee=self.a).removed)
        run("open_accounts", self.a)
        self.a.refresh_from_db()
        self.assertTrue(self.a.is_active)

    def test_invitation(self):
        r = self.client.post("/admin/core/invitation/add/", {"name": "Chandra", "email": "c@example.com", "phone": "", "role": "video", "language": "en"}, follow=True)
        i = Invitation.objects.get()
        self.assertEqual((i.company, i.invited_by, i.role), (self.company, self.me, "video"))
        self.assertContains(r, "/join#")
        r = self.client.post("/admin/core/invitation/add/", {"name": "Chandra", "email": "c@example.com", "phone": "", "role": "video", "language": "en"})
        self.assertContains(r, "invited already")

    def test_only_for_administrators(self):
        self.client.force_login(self.a)
        self.assertEqual(self.client.get("/admin/work/task/").status_code, 302)

    def test_late_number(self):
        Task.objects.create(company=self.company, title="Old", created_by=self.me, assignee=self.a, due_at=timezone.now() - timedelta(hours=1))
        self.assertContains(self.client.get("/admin/work/task/?time=late"), "Old")
