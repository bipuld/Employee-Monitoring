"""Departments that the owner makes, renames and removes."""
from unittest.mock import patch

from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from core.models import Company, Department, Invitation, User
from core.notify import render

from .models import Task


class Departments(APITestCase):
    def setUp(self):
        cache.clear()
        self.company, self.other = Company.objects.create(name="Firm"), Company.objects.create(name="Other")
        self.owner, self.it, self.resa, self.cal, self.stranger = (
            User.objects.create_user(f"98000007{n:02d}", "a-long-pass-1", name=name, role=role, company=firm, email=f"{name.lower()}@example.com")
            for n, (name, role, firm) in enumerate((("Owner", "owner", self.company), ("Ina", "it_manager", self.company), ("Resa", "reservation", self.company), ("Cal", "call", self.company), ("Stranger", "owner", self.other)))
        )

    def as_(self, user):
        c = APIClient()
        c.force_authenticate(User.objects.get(pk=user.pk))
        return c

    def add(self, name="Visa", **more):
        return self.as_(self.owner).post("/api/desks/", {"name": name, **more}, format="json")

    def names(self, user=None):
        return [d["label"] for d in self.as_(user or self.owner).get("/api/desks/").data]

    def test_every_company_starts_with_the_same_six(self):
        self.assertEqual(self.names(), ["IT manager", "Ticket reservation", "Call", "Messenger", "Video", "Staff"])

    def test_only_the_owner_changes_the_list(self):
        for who in (self.it, self.resa):
            c = self.as_(who)
            self.assertEqual((c.post("/api/desks/", {"name": "X1"}).status_code, c.patch("/api/desks/call/", {"name": "X1"}).status_code, c.delete("/api/desks/call/?move_to=staff").status_code), (403, 403, 403))
        self.assertEqual(APIClient().get("/api/desks/").status_code, 401)

    def test_a_new_one_works_like_the_others(self):
        r = self.add("  Visa   papers ", about="Forms")
        key = r.data["value"]
        self.assertEqual((r.status_code, r.data["label"], self.names()[-1]), (201, "Visa papers", "Visa papers"))
        self.assertNotIn("Visa papers", self.names(self.stranger))
        self.assertEqual(self.as_(self.owner).patch(f"/api/people/{self.cal.pk}/", {"role": key}, format="json").data["role_name"], "Visa papers")
        task = self.as_(self.resa).post("/api/tasks/", {"title": "Check the form", "desk": key}, format="json")
        self.assertEqual((task.status_code, task.data["desk_name"]), (201, "Visa papers"))
        self.assertTrue(self.cal.notifications.filter(kind="task_desk").exists())
        self.assertEqual(self.as_(self.cal).post(f"/api/tasks/{task.data['id']}/take/").data["assignee"], self.cal.pk)
        self.assertEqual(self.as_(self.cal).post(f"/api/tasks/{task.data['id']}/pass/", {"desk": "messenger"}, format="json").status_code, 204)  # out of their sight now
        self.assertIn("Visa papers", [d["label"] for d in self.as_(self.owner).get("/api/dashboard/").data["desks"]])
        self.assertFalse(self.as_(self.cal).get("/api/me/").data["manages"])

    def test_names_are_clean_and_used_once(self):
        for bad in ("", "x", "CALL", "owner", "a" * 41):
            self.assertEqual(self.add(bad).status_code, 400, bad)
        self.assertEqual(self.as_(self.stranger).post("/api/desks/", {"name": "Visa"}).status_code, 201)
        self.assertEqual(self.add("Visa").status_code, 201)  # each company has its own

    def test_a_department_of_another_company_is_refused(self):
        key, mine = self.add().data["value"], self.as_(self.stranger)
        self.assertEqual(mine.patch(f"/api/desks/{key}/", {"name": "Mine"}).status_code, 404)
        self.assertEqual(mine.delete(f"/api/desks/{key}/?move_to=staff").status_code, 404)
        self.assertEqual(mine.post("/api/tasks/", {"title": "x", "desk": key}, format="json").status_code, 400)
        self.assertEqual(self.as_(self.stranger).post("/api/invitations/", {"name": "New", "email": "n@example.com", "role": key, "language": "en"}, format="json").status_code, 400)
        self.assertEqual(self.as_(self.owner).patch(f"/api/people/{self.cal.pk}/", {"role": "nothing"}, format="json").status_code, 400)

    def test_renaming_shows_everywhere(self):
        self.assertEqual(self.as_(self.owner).patch("/api/desks/call/", {"name": "Phone desk"}).data["label"], "Phone desk")
        self.assertEqual(self.as_(self.cal).get("/api/me/").data["role_name"], "Phone desk")
        self.assertEqual(self.as_(self.owner).patch("/api/desks/call/", {"name": "phone Desk"}).status_code, 200)

    def test_the_managers_get_another_name_and_keep_their_rights(self):
        self.assertEqual(self.as_(self.owner).patch("/api/desks/it_manager/", {"name": "Manager"}).data["label"], "Manager")
        ina = User.objects.get(company=self.company, role="it_manager")
        me = self.as_(ina).get("/api/me/").data
        self.assertEqual((me["role_name"], me["manages"]), ("Manager", True))
        self.assertEqual(self.as_(self.cal).patch("/api/desks/it_manager/", {"name": "Mine"}).status_code, 403)

    def test_removing_moves_people_tasks_and_invitations(self):
        waiting = Invitation.objects.create(company=self.company, name="New", email="n@example.com", role="call", fingerprint="f", sent_at=timezone.now(), expires_at=timezone.now())
        foreign = Task.objects.create(company=self.other, title="Theirs", desk="call", created_by=self.stranger)
        done = Task.objects.create(company=self.company, title="Old", desk="call", status="done", created_by=self.owner)
        task = Task.objects.create(company=self.company, title="Ring back", desk="call", created_by=self.owner)
        c = self.as_(self.owner)
        for to in ("", "call", "it_manager", "owner", "nothing"):  # never to the IT managers, who have rights
            self.assertEqual(c.delete(f"/api/desks/call/?move_to={to}").status_code, 400, to)
        self.assertEqual(c.delete("/api/desks/call/?move_to=messenger").status_code, 204)
        for row, field in ((self.cal, "role"), (waiting, "role"), (task, "desk"), (done, "desk")):
            row.refresh_from_db()
            self.assertEqual(getattr(row, field), "messenger")
        foreign.refresh_from_db()
        self.assertEqual((foreign.desk, foreign.get_desk_display()), ("call", "Call"))
        self.assertNotIn("Call", self.names())
        self.assertEqual(self.as_(self.resa).post("/api/tasks/", {"title": "x", "desk": "call"}, format="json").status_code, 400)

    def test_the_last_one_and_the_it_managers_stay(self):
        c = self.as_(self.owner)
        for key in ("reservation", "call", "messenger", "video"):
            self.assertEqual(c.delete(f"/api/desks/{key}/?move_to=staff").status_code, 204)
        self.assertEqual(c.delete("/api/desks/staff/?move_to=it_manager").status_code, 400)
        self.assertEqual(c.delete("/api/desks/it_manager/?move_to=staff").status_code, 400)
        self.assertEqual(self.names(), ["IT manager", "Staff"])

    def test_there_is_a_limit(self):
        with patch("core.departments.MOST", 7):
            self.assertEqual([self.add("One1").status_code, self.add("Two2").status_code], [201, 400])

    def test_invited_into_an_own_department(self):
        key = self.add().data["value"]
        r = self.as_(self.owner).post("/api/invitations/", {"name": "New", "email": "n@example.com", "role": key, "language": "en"}, format="json")
        self.assertEqual((r.status_code, r.data["role_name"]), (201, "Visa"))
        joined = self.owner.notifications.create(kind="joined", params={"name": "New", "role": "Visa"})
        self.assertIn("Visa", " ".join(render(joined, "en")))

    def test_the_admin_site(self):
        boss = User.objects.create_superuser("root", "root@example.com", "a-long-pass-1")
        self.client.force_login(boss)
        self.client.post("/admin/core/department/add/", {"company": self.company.pk, "name": "Accounts", "about": ""})
        row = Department.objects.get(company=self.company, name="Accounts")
        self.assertTrue(row.key.startswith("d_"))
        self.assertContains(self.client.post("/admin/core/department/add/", {"company": self.company.pk, "name": "accounts", "about": ""}), "already")
        for page in ("core/department/", f"core/department/{row.pk}/change/", f"core/company/{self.company.pk}/change/", f"core/user/{self.cal.pk}/change/", "core/user/add/", "core/user/?role=" + row.key, "work/task/?desk=" + row.key, "work/task/add/", "core/invitation/add/", "core/invitation/?role=call", ""):
            self.assertContains(self.client.get(f"/admin/{page}"), "Accounts", msg_prefix=page)
        self.client.post(f"/admin/core/department/{row.pk}/change/", {"name": "Finance", "about": ""})
        row.refresh_from_db()
        self.assertEqual(row.name, "Finance")
        user = {"name": "Fin", "username": "", "email": "fin@example.com", "phone": "", "password1": "a-long-pass-91", "password2": "a-long-pass-91"}
        page = self.client.post("/admin/core/user/add/", {**user, "company": self.other.pk, "role": row.key})
        self.assertContains(page, "no such department")
        self.client.post("/admin/core/user/add/", {**user, "company": self.company.pk, "role": row.key})
        fin = User.objects.get(email="fin@example.com")
        self.assertEqual(fin.get_role_display(), "Finance")
        self.client.post(f"/admin/core/user/{fin.pk}/change/", {**user, "name": "Fina", "company": self.company.pk, "role": row.key, "language": "en", "about": "", "is_active": "on"})
        fin.refresh_from_db()
        self.assertEqual((fin.name, fin.username), ("Fina", None))
        self.assertEqual(self.client.post(f"/admin/core/department/{row.pk}/delete/", {"post": "yes"}).status_code, 403)  # someone works there
        User.objects.filter(email="fin@example.com").delete()
        self.client.post(f"/admin/core/department/{row.pk}/delete/", {"post": "yes"})
        self.assertFalse(Department.objects.filter(pk=row.pk).exists())
