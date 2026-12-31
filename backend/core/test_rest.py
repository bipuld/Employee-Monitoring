import time
from datetime import datetime, timedelta, timezone as tz
from unittest.mock import patch

from django.test import Client, TestCase, override_settings

from core import rest
from core.models import Company, User
from work import services
from work.models import Task
from work.tasks import ring


@override_settings(DATABASE_RESTS=True)
class DatabaseRests(TestCase):
    def setUp(self):
        # Start right after a time slot begins, so the result does not depend on the time of day.
        self.now = (time.time() // rest.LONGEST + 1) * rest.LONGEST + 1
        clock = patch("core.rest.time.time", side_effect=lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.addCleanup(rest._next.clear)
        rest._next.clear()
        rest.visit()

    def rings(self):
        with patch("work.services.ring") as run:
            ring()
        return run.called

    def quiet(self):
        """The last round while somebody was there, then nobody."""
        self.assertTrue(self.rings())
        self.now += rest.BUSY + 1

    def test_pauses_when_nobody_is_there_and_goes_on_after_a_visit(self):
        self.quiet()
        with self.assertNumQueries(0):
            ring()
        Client().get("/healthz")
        self.assertFalse(self.rings())
        Client().get("/api/me/")
        self.assertTrue(self.rings())

    def test_never_pauses_longer_than_an_event_is_announced(self):
        self.quiet()
        self.now += rest.LONGEST
        self.assertTrue(self.rings())

    def test_wakes_for_the_next_alarm(self):
        company = Company.objects.create(name="One")
        user = User.objects.create_user(username="a", password="x", company=company)
        soon = datetime.fromtimestamp(self.now, tz.utc) + timedelta(seconds=rest.BUSY + 60)
        Task.objects.create(company=company, title="Call", assignee=user, created_by=user, due_at=soon, alarm_at=soon, alarm=Task.Alarm.SET)
        self.assertEqual(services.next_ring(), soon)
        with patch("core.rest.LONGEST", 10**6):
            self.quiet()
            self.assertFalse(self.rings())
            self.now = soon.timestamp() + 1
            self.assertTrue(self.rings())

    @override_settings(DATABASE_RESTS=False)
    def test_is_off_unless_asked_for(self):
        self.now += 10**5
        self.assertTrue(self.rings())
        self.assertTrue(self.rings())
