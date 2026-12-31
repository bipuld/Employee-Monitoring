from datetime import timedelta
from importlib import import_module

from django.apps import apps
from django.core.files.uploadedfile import SimpleUploadedFile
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
        return {"company": self.company.pk, "title": "Read the rules", "notes": "", "priority": 1, "repeat": "none", "due_at_0": "", "due_at_1": "", "alarm_before": "", "send_to": "everyone", "desk": "", "checklist": "One\nTwo", **by}

    def send(self, **by):
        r = self.client.post("/admin/work/task/add/", self.form(**by))
        self.assertEqual(r.status_code, 302, getattr(r, "context", None) and r.context["errors"])
        return Task.objects.filter(part_of=None).latest("id")

    def test_the_administrator_belongs_to_no_company_and_manages_all(self):
        self.assertIsNone(self.me.company)
        page = self.client.get("/admin/")
        self.assertEqual(next(d["people"] for d in page.context["desks"] if d["value"] == "staff"), 0)
        self.assertNotContains(page, "Open the portal")
        self.assertNotContains(page, "become its owner")
        other = Company.objects.create(name="Second", country="IN")
        ravi = User.objects.create_user("9810000005", "a-long-secret-1", name="Ravi", role=R.CALL, company=other)
        task = self.send(company=other.pk)
        self.assertEqual((task.company, task.created_by, list(task.parts.values_list("assignee__name", flat=True))), (other, self.me, ["Ravi"]))
        # Nobody gets the task of another company.
        for page in (self.client.post("/admin/work/task/add/", self.form(company=other.pk, send_to="people", people=[self.a.pk])), self.client.post("/admin/work/task/add/", self.form(company=""))):
            self.assertEqual(page.status_code, 200)
        self.client.post("/admin/work/task/", {"action": "cancel", "_selected_action": [task.pk]})
        task.refresh_from_db()
        self.assertEqual(task.status, "cancelled")
        self.client.post("/admin/days/entry/add/", {"company": other.pk, "title": "Picnic", "kind": "office", "date": "2030-01-05", "days": 1, "time": "", "yearly": "", "remind": "[0, 1]", "notes": ""})
        self.assertTrue(other.entries.filter(title="Picnic", everyone=True, created_by=self.me).exists())
        self.me.refresh_from_db()
        self.assertEqual((self.me.company, self.me.role), (None, "staff"))  # acting for a company is never saved
        for page in ("", "core/user/?company__id__exact=", "work/task/?company__id__exact=", "work/event/?task__company__id__exact=", "core/call/?caller__company__id__exact=", "core/invitation/?company__id__exact=", "days/entry/?company__id__exact=", "work/task/add/?company=", "core/invitation/add/?role=owner&company="):
            with self.subTest(page):
                self.assertContains(self.client.get(f"/admin/{page}{other.pk if page else ''}"), "Second")
        self.assertContains(self.client.get("/admin/core/user/"), ravi.name)

    def test_a_new_company_and_its_owner(self):
        logo = SimpleUploadedFile("logo.png", b"\x89PNG\r\n\x1a\n123")
        body = {"name": "New Co", "phone": "", "country": "NP", "time_zone": "", "email_domain": "", "mail_provider": "google", "about": "", "accent": "", "website": "", "email": "", "address": "", "city": "", "latitude": "", "longitude": ""}
        page = self.client.post("/admin/core/company/add/", {**body, "new_logo": logo}, follow=True)
        firm = Company.objects.get(name="New Co")
        self.assertContains(page, "Invite the owner")
        self.assertEqual(self.client.get(f"/api/logo/{firm.logo}/")["Content-Type"], "image/png")
        self.client.post("/admin/core/invitation/add/", {"company": firm.pk, "name": "Dev", "email": "d@example.com", "phone": "", "role": "owner", "language": "en"})
        self.assertEqual(Invitation.objects.get(company=firm).role, "owner")
        self.client.post(f"/admin/core/company/{firm.pk}/change/", {**body, "name": "Newer Co", "no_logo": "on", "users-TOTAL_FORMS": 0, "users-INITIAL_FORMS": 0, "departments-TOTAL_FORMS": 0, "departments-INITIAL_FORMS": 0})
        firm.refresh_from_db()
        self.assertEqual((firm.name, firm.logo), ("Newer Co", ""))

    def test_deleting_a_person_or_a_company(self):
        owner = User.objects.create_user(username="chief", email="chief@example.com", password="a-long-secret-1", name="Chief", role=R.OWNER, company=self.company)
        self.send()
        self.assertEqual(self.client.post(f"/admin/core/user/{self.me.pk}/delete/", {"post": "yes"}).status_code, 403)
        self.assertEqual(self.client.post(f"/admin/core/user/{owner.pk}/delete/", {"post": "yes"}).status_code, 403)
        self.assertContains(self.client.get(f"/admin/core/user/{self.a.pk}/delete/"), "Asha")
        self.client.post(f"/admin/core/user/{self.a.pk}/delete/", {"post": "yes"})
        self.assertFalse(User.objects.filter(pk=self.a.pk).exists())
        self.assertContains(self.client.get(f"/admin/core/company/{self.company.pk}/delete/"), "Bina")
        self.client.post(f"/admin/core/company/{self.company.pk}/delete/", {"post": "yes"})
        self.assertEqual((Company.objects.count(), list(User.objects.all()), Task.objects.count()), (0, [self.me], 0))

    def test_old_administrators_leave_the_company_that_has_an_owner(self):
        detach = import_module("core.migrations.0007_system_admins").detach
        User.objects.filter(pk=self.me.pk).update(company=self.company, role="owner")
        detach(apps, None)
        self.me.refresh_from_db()
        self.assertEqual(self.me.company, self.company)  # nobody else owns it
        User.objects.filter(pk=self.a.pk).update(role="owner")
        detach(apps, None)
        self.me.refresh_from_db()
        self.assertEqual((self.me.company, self.me.role), (None, "staff"))

    def test_every_page_opens(self):
        task = self.send()
        pages = ["", "work/task/", "work/task/add/", f"work/task/{task.pk}/change/", "work/event/", "core/user/", "core/user/add/", f"core/user/{self.a.pk}/change/", "core/invitation/", "core/invitation/add/",
                 "core/company/", f"core/company/{self.company.pk}/change/", "core/call/", "inbox/mailaccount/", "admin/logentry/", "days/entry/add/", "days/moved/add/", "core/company/add/"]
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
        r = self.client.post("/admin/core/invitation/add/", {"company": self.company.pk, "name": "Chandra", "email": "c@example.com", "phone": "", "role": "video", "language": "en"}, follow=True)
        i = Invitation.objects.get()
        self.assertEqual((i.company, i.invited_by, i.role), (self.company, self.me, "video"))
        self.assertContains(r, "/join#")
        r = self.client.post("/admin/core/invitation/add/", {"company": self.company.pk, "name": "Chandra", "email": "c@example.com", "phone": "", "role": "video", "language": "en"})
        self.assertContains(r, "invited already")

    def test_only_for_administrators(self):
        self.client.force_login(self.a)
        self.assertEqual(self.client.get("/admin/work/task/").status_code, 302)

    def test_late_number(self):
        Task.objects.create(company=self.company, title="Old", created_by=self.me, assignee=self.a, due_at=timezone.now() - timedelta(hours=1))
        self.assertContains(self.client.get("/admin/work/task/?time=late"), "Old")
