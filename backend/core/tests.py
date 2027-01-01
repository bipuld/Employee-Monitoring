import io
import json
import re
import uuid
from unittest.mock import patch

from channels.testing import WebsocketCommunicator
from django.core import mail as outbox
from django.core.cache import cache
from django.core.management import CommandError, call_command
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient, APITestCase

from . import talk
from .live import make_ticket
from .models import Call, Company, Invitation, Message, User

R = User.Role
PASSWORD = "a-long-pass-1"
MAIL = {"EMAIL_HOST_USER": "sms@example.com", "EMAIL_HOST_PASSWORD": "x", "EMAIL_BACKEND": "django.core.mail.backends.locmem.EmailBackend"}


def team(self):
    cache.clear()
    self.company = Company.objects.create(name="Test Travels")
    self.owner, self.it, self.cal, self.vi = (
        User.objects.create_user(f"980000020{i}", PASSWORD, name=n, role=r, company=self.company, email=f"{n.lower()}@example.com", username="boss" if r == R.OWNER else None)
        for i, (n, r) in enumerate((("Owner", R.OWNER), ("Ina", R.IT_MANAGER), ("Cal", R.CALL), ("Vi", R.VIDEO)))
    )
    self.stranger = User.objects.create_user("9800000299", PASSWORD, name="Stranger", role=R.OWNER, company=Company.objects.create(name="Other"))


def as_(user=None):
    client = APIClient()
    if user:
        client.force_authenticate(user)
    return client


class Accounts(APITestCase):
    setUp = team

    def test_reset_step_by_step(self):
        from core.accounts import new_code
        user = User.objects.exclude(email=None).filter(is_active=True).first()
        code, name = new_code(user), user.signs_in_with
        check = lambda c: as_().post("/api/auth/reset/code/", {"username": name, "code": c}, format="json")
        reset = lambda ticket, password: as_().post("/api/auth/reset/", {"ticket": ticket, "password": password}, format="json")
        self.assertIn("code", check("x").data)
        ticket = check(code).data["ticket"]
        self.assertEqual(check(code).status_code, 400)  # single use
        self.assertIn("password", reset(ticket, "short").data)
        self.assertIn("ticket", reset(ticket + "x", "a-Fresh-pass-91").data)
        self.assertEqual(reset(ticket, "a-Fresh-pass-91").status_code, 200)
        user.refresh_from_db()
        self.assertTrue(user.check_password("a-Fresh-pass-91"))
        self.assertIn("ticket", reset(ticket, "another-Pass-92").data)

    def test_register_accepts_an_unknown_time_zone(self):
        for n, zone, saved in [(1, "Etc/Unknown", ""), (2, "Asia/Katmandu", "Asia/Katmandu")]:
            data = {"company_name": f"Zone {n}", "name": "Maya", "username": f"maya{n}", "phone": f"98410000{n:02}", "email": f"maya{n}@newco.com", "password": PASSWORD, "time_zone": zone}
            self.assertEqual(as_().post("/api/auth/register/", data, format="json").status_code, 201)
            self.assertEqual(User.objects.get(username=f"maya{n}").company.time_zone, saved)

    def test_register_makes_the_owner(self):
        r = as_().post("/api/auth/register/", {"company_name": "New Co", "name": "Maya", "username": "Maya.K", "phone": "98-4100-0000", "email": "maya@newco.com", "password": PASSWORD}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual((r.data["user"]["signs_in_with"], Company.objects.get(name="New Co").email_domain), ("maya.k", "newco.com"))
        self.assertEqual((r.data["user"]["role"], r.data["user"]["phone"]), ("owner", "9841000000"))

    def login(self, who, password=PASSWORD):
        return as_().post("/api/auth/login/", {"username": who, "password": password}, format="json").status_code

    def test_owners_use_a_username_or_their_email_and_staff_their_email(self):
        for who, answer in (("boss", 200), (" BOSS ", 200), ("cal@example.com", 200), ("Cal@Example.com", 200), ("owner@example.com", 200), ("9800000202", 401), ("9800000200", 401), ("nobody", 401), ("cal", 401)):
            self.assertEqual(self.login(who), answer, who)

    def test_nobody_is_locked_out_by_a_new_role(self):
        r = as_(self.owner).patch(f"/api/people/{self.cal.pk}/", {"role": "owner"}, format="json")
        self.assertEqual((r.status_code, self.login("cal@example.com")), (200, 200))  # until there is a username
        self.cal.refresh_from_db()
        self.assertEqual(as_(self.cal).patch("/api/me/", {"username": "boss"}, format="json").status_code, 400)
        self.assertEqual(as_(self.cal).patch("/api/me/", {"username": "a b"}, format="json").status_code, 400)
        self.assertEqual(as_(self.cal).patch("/api/me/", {"username": "Cal.Chief"}, format="json").data["signs_in_with"], "cal.chief")
        self.assertEqual((self.login("cal.chief"), self.login("cal@example.com")), (200, 200))
        as_(self.owner).patch(f"/api/people/{self.cal.pk}/", {"role": "call"}, format="json")
        self.assertEqual((self.login("cal.chief"), self.login("cal@example.com")), (401, 200))
        self.assertEqual(as_(self.vi).patch("/api/me/", {"username": "vi"}, format="json").status_code, 400)

    def test_ten_wrong_passwords_lock_only_that_person(self):
        with patch("rest_framework.throttling.ScopedRateThrottle.allow_request", return_value=True):
            for _ in range(10):
                self.login("cal@example.com", "wrong")
            self.assertEqual((self.login("cal@example.com"), self.login("vi@example.com")), (429, 200))

    def test_createsuperuser_says_who_has_the_email(self):
        User.objects.create_user(password="a-long-pass-1", username="maya", name="Maya", email="maya@example.com", role="owner")
        for email, text in (("Maya@example.com", 'account "maya"'), ("", "")):
            with patch.dict("os.environ", DJANGO_SUPERUSER_PASSWORD="a-long-pass-1"):
                try:
                    call_command("createsuperuser", interactive=False, username="admin", email=email, verbosity=0)
                    self.assertFalse(text)
                except CommandError as e:
                    self.assertTrue(text)
                    self.assertIn(text, str(e))
        self.assertTrue(User.objects.get(username="admin").is_superuser)

    def test_createsuperuser_asks_for_username_email_password(self):
        with patch.dict("os.environ", {"DJANGO_SUPERUSER_PASSWORD": PASSWORD}):
            call_command("createsuperuser", interactive=False, username="Admin", email="admin@example.com", verbosity=0)
        admin = User.objects.get(username="admin")
        self.assertEqual((admin.company, self.login("admin"), self.login("admin", "wrong")), (None, 403, 401))  # it runs the system from /admin/
        self.assertTrue(self.client.login(username="admin", password=PASSWORD))

    def test_a_company_has_its_own_profile_and_logo(self):
        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        self.assertEqual(as_(self.it).put("/api/company/logo/", {"logo": png}, format="json").status_code, 403)
        self.assertEqual(as_(self.owner).put("/api/company/logo/", {"logo": "PHN2Zz4="}, format="json").status_code, 400)
        url = as_(self.owner).put("/api/company/logo/", {"logo": png}, format="json").data["logo"]
        self.assertEqual(as_().get(url)["Content-Type"], "image/png")
        self.cal.refresh_from_db()
        self.assertEqual((as_(self.cal).get("/api/me/").data["company_logo"], as_(self.stranger).get("/api/me/").data["company_logo"]), (url, ""))
        self.assertEqual(as_(self.owner).patch("/api/company/", {"accent": "#db2038", "website": "https://www.example.com/", "city": "Pokhara", "latitude": 28.21, "longitude": 83.99}, format="json").data["website"], "www.example.com")
        for bad in ({"accent": "red"}, {"website": "javascript:alert(1)"}, {"latitude": 3}, {"latitude": 300, "longitude": 1}):
            self.assertEqual(as_(self.owner).patch("/api/company/", bad, format="json").status_code, 400, bad)

    def test_a_new_password_signs_out_other_devices(self):
        tokens = as_().post("/api/auth/login/", {"username": "cal@example.com", "password": PASSWORD}, format="json").data
        c = as_()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens['access']}")
        self.assertEqual(c.post("/api/auth/change-password/", {"old": PASSWORD, "new": "another-pass-2"}, format="json").status_code, 200)
        self.assertEqual(c.get("/api/me/").status_code, 401)

    def test_nobody_changes_their_own_role(self):
        self.assertEqual(as_(self.cal).patch("/api/me/", {"role": "owner", "name": "Cali"}, format="json").data["role"], "call")

    def test_who_may_manage_whom(self):
        url = lambda u: f"/api/people/{u.pk}/"
        self.assertEqual(as_(self.cal).patch(url(self.vi), {"role": "staff"}, format="json").status_code, 403)
        self.assertEqual(as_(self.it).patch(url(self.vi), {"role": "messenger"}, format="json").data["role"], "messenger")
        for change in ((self.it, self.vi, {"role": "owner"}), (self.it, self.owner, {"is_active": False})):
            self.assertEqual(as_(change[0]).patch(url(change[1]), change[2], format="json").status_code, 403)
        self.assertEqual(as_(self.owner).patch(url(self.owner), {"role": "staff"}, format="json").status_code, 400)
        self.assertEqual(as_(self.owner).patch(url(self.stranger), {"role": "staff"}, format="json").status_code, 404)

    def test_phones_are_for_managers(self):
        seen = lambda me: {p["id"]: p["phone"] for p in as_(me).get("/api/people/").data}
        self.assertEqual((seen(self.owner)[self.vi.pk], seen(self.cal)[self.vi.pk]), ("9800000203", ""))

    def test_nothing_about_position_is_stored(self):
        from django.apps import apps

        fields = {f.name for m in apps.get_models() if m._meta.app_label in ("core", "work", "days") and m is not Company for f in m._meta.get_fields()}
        self.assertFalse(fields & {"lat", "lng", "latitude", "longitude", "location", "speed"})


class Invites(APITestCase):
    setUp = team

    def invite(self, me, **extra):
        return as_(me).post("/api/invitations/", {"name": "New Person", "email": "new@example.com", "role": "reservation", **extra}, format="json")

    def join(self, token, **extra):
        return as_().post("/api/auth/join/", {"token": token, "name": "New Person", "phone": "9811111111", "password": PASSWORD, **extra}, format="json")

    def test_without_a_mail_server_the_manager_gets_the_link(self):
        r = self.invite(self.owner)
        self.assertEqual(r.status_code, 201, r.data)
        token = r.data["link"].split("#")[1]
        self.assertEqual(as_().post("/api/auth/invitation/", {"token": token}, format="json").data["role_name"], "Ticket reservation")
        joined = self.join(token, role="owner")
        self.assertEqual(joined.status_code, 201, joined.data)
        self.assertEqual((joined.data["user"]["role"], joined.data["user"]["email_verified"]), ("reservation", False))
        self.assertEqual(self.join(token, phone="9822222222").status_code, 400)  # once only
        self.assertNotIn(token, Invitation.objects.get().fingerprint)

    @override_settings(**MAIL, APP_DOWNLOAD_URL="https://files.example.com/app.apk", PUBLIC_URL="https://staff.example.com")
    def test_the_invitation_has_a_part_for_android_and_one_for_iphone(self):
        for store, language, where in (("", "en", "https://staff.example.com/iphone"), ("https://testflight.apple.com/join/x", "ne", "https://testflight.apple.com/join/x")):
            outbox.outbox.clear()
            with override_settings(IPHONE_APP_URL=store), self.captureOnCommitCallbacks(execute=True):
                self.invite(self.owner, email=f"{language}@example.com", language=language)
            mail = outbox.outbox[0]
            for link in ("https://files.example.com/app.apk", where):
                self.assertIn(link, mail.body)
                self.assertIn(f'href="{link}"', mail.alternatives[0][0])
            self.assertIn('src="https://staff.example.com/api/app/qr.png"', mail.alternatives[0][0])

    @override_settings(**MAIL)
    def test_by_email(self):
        with self.captureOnCommitCallbacks(execute=True):
            r = self.invite(self.owner)
        self.assertEqual(r.data["link"], "")
        self.assertIn("Ticket reservation", outbox.outbox[0].body)
        self.assertNotIn("Android", outbox.outbox[0].body)
        self.assertNotIn("chalak", (outbox.outbox[0].subject + outbox.outbox[0].alternatives[0][0]).lower())
        token = re.search(r"/join#(\S+)", outbox.outbox[0].body)[1]
        self.assertTrue(self.join(token).data["user"]["email_verified"])

    def test_who_may_invite(self):
        self.assertEqual(self.invite(self.cal).status_code, 403)
        self.assertEqual(self.invite(self.it, role="it_manager").status_code, 400)
        self.assertEqual(self.invite(self.it).status_code, 201)


class Talk(APITestCase):
    setUp = team

    def say(self, me, chat, text="Hello"):
        return as_(me).post(f"/api/chats/{chat}/", {"client_id": str(uuid.uuid4()), "text": text}, format="json")

    def test_everyone_can_write_to_everyone(self):
        self.assertEqual(self.say(self.cal, f"direct-{self.owner.pk}").status_code, 201)
        self.assertEqual(self.say(self.vi, "team").status_code, 201)
        chats = {c["key"]: c for c in as_(self.owner).get("/api/chats/").data["chats"]}
        self.assertEqual((chats[f"direct-{self.cal.pk}"]["unread"], chats["team"]["unread"]), (1, 1))
        self.assertEqual(self.say(self.cal, f"direct-{self.stranger.pk}").status_code, 404)

    def test_two_people_talk_alone(self):
        m = self.say(self.cal, f"direct-{self.vi.pk}").data["id"]
        self.assertEqual(as_(self.owner).put(f"/api/messages/{m}/react/", {"sign": "👍"}, format="json").status_code, 404)
        self.assertEqual(as_(self.vi).put(f"/api/messages/{m}/react/", {"sign": "👍"}, format="json").status_code, 200)

    def test_a_photo(self):
        url = f"/api/chats/direct-{self.vi.pk}/media/?client_id={uuid.uuid4()}"
        self.assertEqual(as_(self.cal).generic("POST", url, b"\xff\xd8\xff" + b"0" * 50, content_type="application/octet-stream").status_code, 201)
        path = as_(self.vi).get(f"/api/messages/{Message.objects.get().pk}/media/").data["path"]
        self.assertEqual(self.client.get(path)["Content-Type"], "image/jpeg")

    def test_video_call(self):
        call = as_(self.cal).post("/api/calls/", {"chat": f"direct-{self.vi.pk}", "video": True}, format="json").data
        self.assertEqual((call["state"], call["person"]), ("ringing", self.vi.pk))
        self.assertEqual(as_(self.owner).post("/api/calls/", {"chat": f"direct-{self.vi.pk}", "video": False}, format="json").status_code, 409)
        self.assertEqual(as_(self.owner).post(f"/api/calls/{call['id']}/answer/").status_code, 404)
        # The caller prepares while it rings, the other one gets everything with the answer.
        self.assertEqual(as_(self.cal).post(f"/api/calls/{call['id']}/setup/").status_code, 200)
        self.assertEqual(as_(self.vi).post(f"/api/calls/{call['id']}/setup/").status_code, 404)
        answered = as_(self.vi).post(f"/api/calls/{call['id']}/answer/").data
        self.assertEqual((answered["state"], answered["setup"]["first"], answered["setup"]["video"]), ("active", False, True))
        self.assertTrue(as_(self.cal).post(f"/api/calls/{call['id']}/setup/").data["first"])
        self.assertEqual(as_(self.vi).post(f"/api/calls/{call['id']}/end/").data["state"], "ended")

    @override_settings(TURN_KEY_ID="id", TURN_KEY_TOKEN="token")
    def test_relay_servers(self):
        relay = {"urls": ["turn:relay.example.com"], "username": "u", "credential": "c"}
        with patch("core.talk.urllib.request.urlopen", return_value=io.BytesIO(json.dumps({"iceServers": [relay]}).encode())) as ask:
            self.assertIn(relay, talk.ice_servers(self.cal))
            self.assertIn(relay, talk.ice_servers(self.vi))
            self.assertEqual(ask.call_count, 1)
        cache.clear()
        with patch("core.talk.urllib.request.urlopen", side_effect=OSError):
            self.assertNotIn(relay, talk.ice_servers(self.cal))  # the call goes on without

    def test_group_call(self):
        call = as_(self.owner).post("/api/calls/", {"chat": "team", "video": False}, format="json").data
        self.assertEqual(as_(self.vi).post(f"/api/calls/{call['id']}/answer/").data["members"], [self.owner.pk, self.vi.pk])
        for me in (self.owner, self.vi):
            as_(me).post(f"/api/calls/{call['id']}/end/")
        self.assertEqual(Call.objects.get().state, "ended")

    def test_schema(self):
        self.assertEqual(self.client.get("/api/schema/").status_code, 200)


class Live(TransactionTestCase):
    setUp = team

    async def test_news_of_a_task_arrives_at_once(self):
        from asgiref.sync import sync_to_async

        from config.asgi import application

        def open_(user):
            return WebsocketCommunicator(application, f"/ws/live/?ticket={make_ticket(user)}")

        cal, vi = open_(self.cal), open_(self.vi)
        self.assertTrue((await cal.connect(timeout=20))[0])
        self.assertTrue((await vi.connect(timeout=20))[0])
        r = await sync_to_async(as_(self.owner).post)("/api/tasks/", {"title": "Call the hotel", "assignee": self.cal.pk}, format="json")
        self.assertEqual(r.status_code, 201)
        got = []
        while not {"task", "notice"} <= {m["type"] for m in got}:
            got.append(await cal.receive_json_from(timeout=20))
        others = []
        while not await vi.receive_nothing(timeout=0.3):
            others.append((await vi.receive_json_from())["type"])
        self.assertFalse({"task", "notice"} & set(others))
        await cal.disconnect(timeout=20)
        await vi.disconnect(timeout=20)
        bad = WebsocketCommunicator(application, "/ws/live/?ticket=wrong")
        self.assertFalse((await bad.connect(timeout=20))[0])
