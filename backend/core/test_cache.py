from django.test import SimpleTestCase
from rest_framework.test import APIClient, APITestCase

from core import cache as module
from core.models import User
from core.tests import team
from work.models import Task


class WithoutRedis(SimpleTestCase):
    def setUp(self):
        self.addCleanup(setattr, module, "_down_until", 0)

    def test_falls_back_to_memory(self):
        cache = module.SafeRedisCache("redis://127.0.0.1:1/0", {"OPTIONS": {"socket_connect_timeout": 0.2}})
        cache.clear()
        with self.assertLogs("core.cache", "ERROR") as logs:
            module._down_until = 0
            cache.set("a", 1, 60)
            self.assertEqual(cache.get("a"), 1)
            self.assertTrue(cache.add("n", 0, 60))
            self.assertEqual(cache.incr("n"), 1)
            self.assertEqual(cache.get_many(["a", "b"]), {"a": 1})
        self.assertEqual(len(logs.output), 1)  # does not wait for Redis on every call


class CachedFigures(APITestCase):
    setUp = team

    def get(self, path, user=None):
        client = APIClient()
        client.force_authenticate(user or self.owner)
        return client.get(path).data

    def test_dashboard_is_cached_until_a_task_changes(self):
        self.assertEqual(self.get("/api/dashboard/")["totals"]["open"], 0)
        with self.assertNumQueries(0):
            self.get("/api/dashboard/")
        client = APIClient()
        client.force_authenticate(self.cal)
        with self.captureOnCommitCallbacks(execute=True):
            task = client.post("/api/tasks/", {"title": "Call the hotel"}, format="json").data
        self.assertEqual(self.get("/api/dashboard/")["totals"]["open"], 1)
        self.assertEqual(self.get("/api/summary/", self.cal)["open"], 1)
        with self.captureOnCommitCallbacks(execute=True):
            client.post(f"/api/tasks/{task['id']}/status/", {"status": "done"}, format="json")
        self.assertEqual(self.get("/api/dashboard/")["totals"]["open"], 0)
        self.assertEqual(Task.objects.get().status, "done")

    def test_a_new_person_appears_at_once(self):
        before = len(self.get("/api/dashboard/")["people"])
        with self.captureOnCommitCallbacks(execute=True):
            User.objects.create_user("9800000777", "a-long-pass-1", name="New", role=User.Role.CALL, company=self.company)
        self.assertEqual(len(self.get("/api/dashboard/")["people"]), before + 1)

    def test_people_do_not_share_an_answer(self):
        self.get("/api/summary/", self.owner)
        Task.objects.create(company=self.company, title="Mine", created_by=self.cal, assignee=self.cal)
        self.assertEqual(self.get("/api/summary/", self.cal)["open"], 1)
