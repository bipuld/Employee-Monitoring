import io
import re
import urllib.error
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.urls import reverse

from core import accounts
from core.models import Company, User

REFUSED = b'{"code": "unauthorized", "message": "Key not found, ask help@example.com"}'


def refuse(*args, **kwargs):
    raise urllib.error.HTTPError("https://api.brevo.com", 401, "Unauthorized", {}, io.BytesIO(REFUSED))


@override_settings(BREVO_API_KEY="x", EMAIL_FROM="office@example.com")
class WhyNoEmail(TestCase):
    def setUp(self):
        self.boss = User.objects.create_superuser("boss", "boss@example.com", "a-long-pass-1")

    def send_test(self):
        self.client.force_login(self.boss)
        data = {"action": "test_email", "_selected_action": [self.boss.pk]}
        return self.client.post(reverse("admin:core_user_changelist"), data, follow=True)

    def test_a_superuser_gets_reset_codes(self):
        self.assertTrue(self.boss.email_verified)
        with patch("core.mail._brevo") as sent:
            accounts.forgot(self.boss)
        self.assertEqual(sent.call_args.args[0], "boss@example.com")

    def test_an_owner_can_type_the_email_or_the_username(self):
        for typed in ("boss@example.com", "Boss"):
            with patch("core.mail._brevo") as sent:
                self.client.post("/api/auth/forgot/", {"username": typed}, content_type="application/json")
            code = re.search(r"\b\d{6}\b", sent.call_args.args[2]).group()
            answer = self.client.post("/api/auth/reset/code/", {"username": typed, "code": code}, content_type="application/json")
            self.assertIn("ticket", answer.json())

    def test_an_owner_signs_in_with_the_username_or_the_email(self):
        User.objects.filter(pk=self.boss.pk).update(is_superuser=False, is_staff=False, role="owner", company=Company.objects.create(name="Office"))
        for typed in ("Boss", "boss", "Boss@example.com"):
            r = self.client.post("/api/auth/login/", {"username": typed, "password": "a-long-pass-1"}, content_type="application/json")
            self.assertEqual(r.status_code, 200, typed)
        User.objects.create_user(username="tek", email="tek@example.com", name="Tek", company=Company.objects.get(), password="a-long-pass-2")
        for typed, status in (("tek@example.com", 200), ("tek", 401)):
            r = self.client.post("/api/auth/login/", {"username": typed, "password": "a-long-pass-2"}, content_type="application/json")
            self.assertEqual(r.status_code, status, typed)

    def test_the_log_says_why_no_code_was_sent(self):
        self.boss.email_verified = False
        with self.assertLogs("core.accounts", "WARNING") as logs, patch("core.mail._brevo") as sent:
            accounts.forgot(self.boss)
            accounts.forgot(None)
        self.assertFalse(sent.called)
        self.assertIn("not confirmed", logs.output[0])
        self.assertIn("no active account", logs.output[1])

    def test_admin_shows_the_answer_of_the_mail_service(self):
        with self.assertLogs("core.mail", "ERROR") as logs, patch("urllib.request.urlopen", refuse):
            page = self.send_test()
        self.assertContains(page, "HTTPError 401 Key not found")
        self.assertNotIn("help@example.com", logs.output[0])
        with patch("core.mail._brevo"):
            self.assertContains(self.send_test(), "Handed over to the mail service")
