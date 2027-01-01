"""Waking Android phones for calls, messages and alarms."""
import io
import json
import urllib.error
from unittest.mock import patch

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APITestCase

from . import firebase
from .models import PushDevice
from .notify import notify
from .tests import as_, team

PEM = rsa.generate_private_key(65537, 2048).private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
KEY = json.dumps({"project_id": "demo", "client_email": "push@demo.example.com", "private_key": PEM})
TOKEN = "phone:" + "a" * 140


@override_settings(FIREBASE_KEY=KEY)
class Phones(APITestCase):
    def setUp(self):
        team(self)
        firebase._pass.update(value="", until=0.0)
        self.sent = []
        self.answer = None

        def server(wish, timeout):
            if wish.full_url == firebase.TOKEN_URL:
                return io.BytesIO(b'{"access_token": "pass", "expires_in": 3600}')
            self.sent.append((wish.get_header("Authorization"), json.loads(wish.data)["message"]))
            if self.answer:
                raise urllib.error.HTTPError(wish.full_url, self.answer, "", {}, None)
            return io.BytesIO(b"{}")

        box = patch("core.firebase.urllib.request.urlopen", side_effect=server)
        box.start()
        self.addCleanup(box.stop)
        self.assertEqual(as_(self.vi).post("/api/push-device/", {"token": TOKEN}, format="json").data, {"on": True})

    def last(self):
        return self.sent[-1][1]["data"]

    def call(self):
        with self.captureOnCommitCallbacks(execute=True):
            return as_(self.cal).post("/api/calls/", {"chat": f"direct-{self.vi.pk}", "video": True}, format="json").data["id"]

    def act(self, who, call, action):
        with self.captureOnCommitCallbacks(execute=True):
            as_(who).post(f"/api/calls/{call}/{action}/")

    def test_a_call_wakes_the_phone_and_stops_when_answered(self):
        call = self.call()
        allowed, message = self.sent[0]
        self.assertEqual((allowed, message["token"], message["android"]), ("Bearer pass", TOKEN, {"priority": "HIGH", "ttl": "40s"}))
        self.assertEqual((message["data"]["kind"], message["data"]["call"], message["data"]["name"]), ("call", call, self.cal.name))
        self.assertNotIn("title", message["data"])  # Android would show it by itself, without ringing
        self.act(self.vi, call, "answer")
        self.assertEqual(self.last(), {"kind": "call_over", "call": call})
        self.act(self.cal, call, "end")
        self.assertEqual(len(self.sent), 2)

    def test_it_stops_when_the_caller_gives_up(self):
        call = self.call()
        self.act(self.cal, call, "end")
        kinds = [m["data"].get("kind") for _, m in self.sent]
        self.assertIn("call_over", kinds)
        self.assertEqual(json.loads(next(m["data"]["body"] for _, m in self.sent if "body" in m["data"]))["kind"], "missed_call")

    def test_a_removed_app_is_forgotten(self):
        self.answer = 404
        self.call()
        self.assertFalse(PushDevice.objects.exists())

    def test_an_alarm_rings_in_the_app(self):
        with self.captureOnCommitCallbacks(execute=True):
            notify([self.vi], "task_alarm", title="Send the tickets", task=5)
        self.assertEqual(self.last(), {"kind": "alarm", "task": "5", "name": "Send the tickets"})

    def test_tokens(self):
        for token in ("short", "a b" * 40, "x" * 600):
            self.assertEqual(as_(self.vi).post("/api/push-device/", {"token": token}, format="json").status_code, 400)
        with override_settings(FIREBASE_KEY=""):
            self.assertEqual(as_(self.vi).post("/api/push-device/", {"token": TOKEN}, format="json").data, {"on": False})


class Keys(SimpleTestCase):
    def test_a_wrong_key_switches_it_off(self):
        for text in ("", "nonsense", "[]", '{"project_id": "x"}'):
            with override_settings(FIREBASE_KEY=text):
                self.assertFalse(firebase.ready())
