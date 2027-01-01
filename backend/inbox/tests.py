import base64
import imaplib
import io
import json
from email.message import EmailMessage
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlsplit

from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APIClient, APITestCase

from core.models import Company, Notification, User

from . import box, google, servers, tasks
from .models import MailAccount


def letter(subject="Fare for Pokhara", sender="Air Desk <desk@airline.example>", html="", file=None):
    m = EmailMessage()
    m["From"], m["To"], m["Subject"], m["Date"], m["Message-ID"] = sender, "resa@office.example", subject, "Thu, 31 Dec 2026 10:00:00 +0545", "<one@airline.example>"
    m.set_content("The fare is 4500.")
    if html:
        m.add_alternative(html, subtype="html")
    if file:
        m.add_attachment(file, maintype="application", subtype="pdf", filename="ticket.pdf")
    return m.as_bytes()


class FakeServer:
    """Answers in the shape in which imaplib hands over the words of a mail server."""

    def __init__(self, *letters):
        self.letters = {i: [raw, set()] for i, raw in enumerate(letters, 1)}
        self.bin, self.capabilities, self.literal, self.validity = [], ("IMAP4REV1", "MOVE"), None, b"7"

    def noop(self):
        return "OK", [b""]

    logout = noop

    def list(self):
        return "OK", [b'(\\HasNoChildren) "/" "INBOX"', b'(\\HasNoChildren \\Trash) "/" "[Gmail]/Bin"', b'(\\HasNoChildren \\Sent) "/" "[Gmail]/Sent Mail"']

    def select(self, name, readonly=False):
        self.readonly = readonly
        return "OK", [b"1"]

    def response(self, code):
        return code, [self.validity]

    def uid(self, command, *args):
        if command == "SEARCH":
            word, self.literal = self.literal, None
            return "OK", [" ".join(str(n) for n, (raw, _) in self.letters.items() if not word or word in raw).encode()]
        chosen = [n for n in map(int, args[0].split(",")) if n in self.letters]
        if command == "FETCH":
            out = []
            for n in chosen:
                raw, flags = self.letters[n]
                f = " ".join(flags).encode()
                if "SIZE" in args[1]:
                    out.append(b"%d (UID %d RFC822.SIZE %d)" % (n, n, len(raw)))
                elif "HEADER" in args[1]:
                    part = b'("APPLICATION" "PDF" ("NAME" "a") NIL NIL "BASE64" 9 NIL ("ATTACHMENT" NIL) NIL)' if b"ticket.pdf" in raw else b'("TEXT" "PLAIN" NIL NIL NIL "7BIT" 9 1)'
                    out += [(b"%d (UID %d FLAGS (%s) BODYSTRUCTURE %s BODY[HEADER.FIELDS (FROM TO SUBJECT DATE)] {9}" % (n, n, f, part), raw.split(b"\n\n")[0] + b"\n\n"), b")"]
                else:
                    out += [(b"%d (UID %d FLAGS (%s) BODY[] {%d}" % (n, n, f, len(raw)), raw), b")"]
            return "OK", out or [None]
        if self.readonly:
            raise imaplib.IMAP4.error("read only")
        for n in chosen:
            if command == "STORE":
                (self.letters[n][1].add if args[1].startswith("+") else self.letters[n][1].discard)(args[2].strip("()"))
            elif command == "MOVE":
                self.bin.append(self.letters.pop(n))
        return "OK", [b""]


class Mail(APITestCase):
    def setUp(self):
        cache.clear()
        self.company = Company.objects.create(name="Test Office", email_domain="office.example")
        self.owner = User.objects.create_user("9800000501", "a-long-pass-1", name="Owner", role="owner", company=self.company, email="md@office.example")
        self.resa = User.objects.create_user("9800000502", "a-long-pass-1", name="Resa", role="reservation", company=self.company, email="resa@office.example")
        self.server = FakeServer(letter(), letter("Ticket", file=b"%PDF-1", html='<p onclick="x()">Hi</p><script>steal()</script><form action="https://bad.example"><input></form><img src="https://spy.example/a.png">'))
        self.addCleanup(lambda: [box.forget(u.pk) for u in (self.owner, self.resa)])

    def as_(self, user):
        c = APIClient()
        c.force_authenticate(user)
        return c

    def connect(self, user=None, **body):
        user = user or self.resa
        p = patch("inbox.box.dial", return_value=self.server)
        self.dial = p.start()
        self.addCleanup(p.stop)
        q = patch("inbox.servers.receivers", return_value=["smtp.google.com"]), patch("inbox.servers.public_address", side_effect=lambda host: host)
        for one in q:
            one.start()
            self.addCleanup(one.stop)
        return self.as_(user).post("/api/mail/", {"address": user.email, "password": "abcd efgh ijkl mnop", **body}, format="json")

    def test_any_address_can_be_connected(self):
        self.assertEqual(self.as_(self.resa).get("/api/mail/").data["address"], "resa@office.example")
        self.assertTrue(self.connect(address="resa@gmail.com").data["connected"])
        self.assertEqual(self.dial.call_args.args[:2], ("imap.gmail.com", "resa@gmail.com"))

    def test_the_password_is_not_readable_and_not_given_back(self):
        r = self.connect()
        row = MailAccount.objects.get()
        self.assertNotIn("abcd", row.secret + str(r.data))
        self.assertEqual(box.unseal(row.secret), "abcdefghijklmnop")

    def test_a_wrong_password_is_not_kept(self):
        with patch("inbox.box.dial", side_effect=box.MailProblem("refused", "No.")), patch("inbox.servers.receivers", return_value=[]), patch("inbox.servers.public_address", side_effect=lambda host: host):
            r = self.as_(self.resa).post("/api/mail/", {"address": "resa@office.example", "password": "x"}, format="json")
        self.assertEqual((r.status_code, MailAccount.objects.count()), (400, 0))

    def test_the_owner_cannot_read_the_mail_of_others(self):
        self.connect()
        self.assertEqual(self.as_(self.owner).get("/api/mail/list/").status_code, 409)
        self.assertFalse(self.as_(self.owner).get("/api/mail/").data["connected"])

    def test_list_search_and_read(self):
        self.connect()
        c = self.as_(self.resa)
        rows = c.get("/api/mail/list/").data["messages"]
        self.assertEqual([(m["uid"], m["subject"], m["files"], m["seen"]) for m in rows], [(2, "Ticket", True, False), (1, "Fare for Pokhara", False, False)])
        self.assertEqual([m["uid"] for m in c.get("/api/mail/list/", {"q": "Pokhara"}).data["messages"]], [1])
        one = c.get("/api/mail/inbox/2/").data
        self.assertEqual((one["text"].strip(), one["remote"], one["files"][0]["name"]), ("The fare is 4500.", True, "ticket.pdf"))
        for bad in ("steal()", "onclick", "<form", "https:'", "img-src data: https:"):
            self.assertNotIn(bad, one["html"])
        self.assertIn("img-src data: https:", c.get("/api/mail/inbox/2/", {"pictures": 1}).data["html"])
        self.assertTrue(c.get("/api/mail/list/").data["messages"][0]["seen"])
        f = APIClient().get(one["files"][0]["url"])
        self.assertEqual((f.content, f.headers["Content-Disposition"]), (b"%PDF-1", 'attachment; filename="ticket.pdf"'))
        self.assertEqual((APIClient().get("/api/mail/file/forged/").status_code, c.get("/api/mail/inbox/99/").status_code, c.get("/api/mail/other/1/").status_code), (404, 404, 400))

    def test_star_and_bin(self):
        self.connect()
        c = self.as_(self.resa)
        self.assertEqual(c.patch("/api/mail/inbox/1/", {"star": True, "seen": False}, format="json").status_code, 204)
        self.assertTrue(c.get("/api/mail/list/").data["messages"][1]["star"])
        self.assertEqual(c.delete("/api/mail/inbox/1/").status_code, 204)
        self.assertEqual((len(self.server.bin), len(c.get("/api/mail/list/").data["messages"])), (1, 1))

    def test_a_reply_goes_out_from_the_own_address(self):
        self.connect()
        with patch("inbox.box.SmtpSecure") as smtp:
            server = smtp.return_value.__enter__.return_value
            server.send_message.return_value = {}
            r = self.as_(self.resa).post("/api/mail/send/", {"to": ["desk@airline.example"], "subject": "Re: Fare\r\nBcc: x@y.example", "text": "Please book.", "folder": "inbox", "uid": 1}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        m = server.send_message.call_args[0][0]
        self.assertEqual((m["From"], m["In-Reply-To"], m["Bcc"]), ("Resa <resa@office.example>", "<one@airline.example>", None))
        self.assertEqual(self.as_(self.resa).post("/api/mail/send/", {"to": ["nobody"], "text": "x"}, format="json").status_code, 400)

    def test_files_blind_copies_and_passing_on(self):
        self.connect()
        with patch("inbox.box.SmtpSecure") as smtp:
            server = smtp.return_value.__enter__.return_value
            server.send_message.return_value = {}
            body = {"to": ["a@guest.example"], "bcc": ["boss@office.example"], "text": "See this", "folder": "inbox", "uid": 2, "forward": True, "files": [{"name": "../फाइल.txt", "data": base64.b64encode(b"hello").decode()}]}
            r = self.as_(self.resa).post("/api/mail/send/", body, format="json")
        self.assertEqual((r.status_code, r.data), (200, {"refused": [], "sender": ""}))
        m = server.send_message.call_args[0][0]
        self.assertEqual([(f.get_filename(), f.get_payload(decode=True)) for f in m.iter_attachments()], [(".._फाइल.txt", b"hello"), ("ticket.pdf", b"%PDF-1")])
        self.assertEqual((m["Bcc"], m["In-Reply-To"]), ("boss@office.example", None))
        mega = "A" * (4 * 1024 * 1024)  # three megabytes as a file
        with patch("inbox.box.SmtpSecure") as smtp:
            smtp.return_value.__enter__.return_value.send_message.return_value = {}
            for data, status in ((mega * 3, 200), ("%%", 400), (mega * 3 + mega[: 2 * 1024 * 1024], 400), (mega * 4, 400)):
                r = self.as_(self.resa).post("/api/mail/send/", {"to": ["a@guest.example"], "text": "x", "files": [{"name": "a", "data": data}]}, format="json")
                self.assertEqual(r.status_code, status, len(data))
                self.assertTrue(status == 200 or "files" in r.data)
        self.assertEqual(APIClient().post("/api/mail/send/", {"to": ["a@guest.example"], "text": "x"}, format="json").status_code, 401)

    def relay(self, answers, **body):
        """Send where the ports for mail are closed. Gives the answer and what Brevo was asked."""
        asked = []

        def brevo(path, body=None, timeout=0):
            asked.append((path, body))
            answer = answers["domain" if "domains" in path else "send"]
            if isinstance(answer, int):
                raise HTTPError("https://api.brevo.example", answer, "", {}, io.BytesIO(b"{}"))
            return answer

        with patch("inbox.box.SmtpSecure", side_effect=TimeoutError), patch("inbox.box.Smtp", side_effect=TimeoutError) as self.smtp, patch("inbox.relay.call", brevo), patch("inbox.box.fetch", return_value=(b"", letter(file=b"%PDF-1"))):
            r = self.as_(self.resa).post("/api/mail/send/", {"to": ["a@guest.example"], "cc": ["b@guest.example"], "subject": "Fare", "text": "Hello", **body}, format="json")
        return r, asked

    @override_settings(BREVO_API_KEY="k", DEFAULT_FROM_EMAIL="System <system@host.example>")
    def test_closed_ports_send_over_the_web(self):
        self.connect()
        self.server.append = lambda *a: self.copies.append(a) or ("OK", [b""])
        self.copies = []
        r, asked = self.relay({"domain": {"authenticated": True}, "send": {}}, folder="inbox", uid=1, files=[{"name": "a.txt", "data": "aGk="}])
        self.assertEqual((r.status_code, r.data), (200, {"refused": [], "sender": "system@host.example"}))
        sent = asked[-1][1]
        self.assertEqual((sent["sender"]["email"], sent["replyTo"]["email"], sent["to"], sent["cc"]), ("system@host.example", "resa@office.example", [{"email": "a@guest.example"}], [{"email": "b@guest.example"}]))
        self.assertEqual((sent["attachment"], sent["textContent"].strip(), sent["headers"]["In-Reply-To"]), ([{"name": "a.txt", "content": "aGk="}], "Hello", "<one@airline.example>"))
        self.assertEqual(len(self.copies), 1)
        # The closed port is remembered, and a confirmed address of an authenticated domain is the sender.
        User.objects.filter(pk=self.resa.pk).update(email_verified=True)
        self.resa.refresh_from_db()
        r, asked = self.relay({"domain": {"authenticated": True}, "send": {}})
        self.assertEqual((r.data["sender"], asked[-1][1]["sender"], self.smtp.call_count), ("", {"name": "Resa", "email": "resa@office.example"}, 0))

    @override_settings(BREVO_API_KEY="k", RELAY_PER_DAY=1)
    def test_over_the_web_has_limits_and_clear_words(self):
        self.connect()
        with self.assertLogs("inbox.relay", "ERROR"):
            self.assertEqual(self.relay({"domain": 404, "send": 400})[0].status_code, 400)
        r, asked = self.relay({"domain": 404, "send": {}})
        self.assertEqual((r.status_code, r.data["code"], asked), (429, "limit", []))

    @override_settings(BREVO_API_KEY="")
    def test_closed_ports_without_another_way(self):
        self.connect()
        r, asked = self.relay({})
        self.assertEqual((r.status_code, asked), (502, []))
        self.assertIn("blocks", r.data["detail"])

    def test_new_mail_is_told_once_and_only_to_its_reader(self):
        self.connect()
        tasks.look()
        self.assertEqual(Notification.objects.count(), 0)  # what was there before is not news
        self.server.letters[3] = [letter("Group booking"), set()]
        tasks.look()
        tasks.look()
        n = Notification.objects.get()
        self.assertEqual((n.user, n.kind, n.params["title"]), (self.resa, "mail_new", "Group booking"))

    def test_a_password_that_stopped_working_asks_to_connect_again(self):
        self.connect()
        box.forget(self.resa.pk)
        self.dial.side_effect = box.MailProblem("refused", "No.")
        tasks.look()
        self.assertTrue(self.as_(self.resa).get("/api/mail/").data["broken"])
        self.assertEqual(self.as_(self.resa).get("/api/mail/list/").data["code"], "reconnect")

    def test_leaving_removes_the_password(self):
        self.connect()
        self.connect(self.owner)
        self.resa.is_active = False
        self.resa.save(update_fields=["is_active"])
        self.assertEqual(MailAccount.objects.get().user, self.owner)
        self.assertEqual(self.as_(self.owner).patch("/api/company/", {"email_domain": "@New.Example"}, format="json").data["email_domain"], "new.example")
        self.assertEqual(MailAccount.objects.count(), 1)  # a mailbox can be anywhere

    def test_the_domain_is_set_by_the_owner_and_never_a_public_one(self):
        self.assertEqual(self.as_(self.resa).patch("/api/company/", {"email_domain": "x.example"}, format="json").status_code, 403)
        for bad in ("gmail.com", "localhost", "10.0.0.1", "a b.com", "-x.com"):
            self.assertEqual(self.as_(self.owner).patch("/api/company/", {"email_domain": bad}, format="json").status_code, 400, bad)


def id_token(address, sure=True):
    body = base64.urlsafe_b64encode(json.dumps({"email": address, "email_verified": sure}).encode()).decode().rstrip("=")
    return f"x.{body}.x"


@override_settings(GOOGLE_CLIENT_ID="id", GOOGLE_CLIENT_SECRET="secret", PUBLIC_URL="https://staff.example.com")
class WithGoogle(APITestCase):
    def setUp(self):
        cache.clear()
        google._passes.clear()
        self.company = Company.objects.create(name="Office", email_domain="office.example")
        self.resa, self.boss = (User.objects.create_user(f"98000002{n:02d}", "a-long-pass-1", name=name, company=self.company, email=f"{name}@office.example") for n, name in enumerate(("resa", "boss")))
        self.server = FakeServer(letter())

    def tearDown(self):
        for u in (self.resa, self.boss):
            box.forget(u.pk)

    def as_(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def begin(self, user, **body):
        url = self.as_(user).post("/api/mail/google/", body, format="json").data["url"]
        return dict(parse_qsl(urlsplit(url).query))

    def finish(self, user, state, address="resa@office.example", scope=google.MAIL, sure=True):
        found = {"scope": f"openid email {scope}", "id_token": id_token(address, sure), "refresh_token": "keep-this", "access_token": "first", "expires_in": 3600}
        with patch("inbox.google.call", return_value=found) as self.call, patch("inbox.box.dial", return_value=self.server) as self.dial:
            return self.as_(user).put("/api/mail/google/", {"code": "c", "state": state}, format="json")

    def test_connect_read_and_send_without_a_password(self):
        asked = self.begin(self.resa)
        self.assertEqual((asked["redirect_uri"], asked["login_hint"], asked["access_type"]), ("https://staff.example.com/api/mail/google/back/", "resa@office.example", "offline"))
        r = self.finish(self.resa, asked["state"])
        self.assertEqual((r.status_code, r.data["connected"], r.data["address"]), (200, True, "resa@office.example"))
        row = MailAccount.objects.get(user=self.resa)
        self.assertEqual((row.kind, box.unseal(row.secret)), ("google", "keep-this"))
        self.assertNotIn("keep-this", row.secret)
        with patch("inbox.google.call", return_value={"access_token": "second", "expires_in": 3600}) as call, patch("inbox.box.dial", return_value=self.server) as dial:
            self.assertEqual(len(self.as_(self.resa).get("/api/mail/list/").data["messages"]), 1)
            self.assertEqual(dial.call_args.kwargs, {"token": "second"})
            sent = self.as_(self.resa).post("/api/mail/send/", {"to": ["guest@example.com"], "subject": "Hi", "text": "Hello"}, format="json")
            self.assertEqual(sent.status_code, 200)
            self.assertEqual(call.call_args.args[0], google.SEND)
            self.assertEqual(call.call_count, 2)  # one renewal, one email
        with patch("inbox.google.call") as call:
            self.as_(self.resa).delete("/api/mail/")
            self.assertEqual(call.call_args.args[0], google.REVOKE)

    def test_a_link_of_someone_else_connects_nothing(self):
        state = self.begin(self.boss)["state"]
        self.assertEqual(self.finish(self.resa, state).status_code, 400)
        self.assertEqual(self.finish(self.resa, "made-up").status_code, 400)
        self.assertFalse(self.call.called or MailAccount.objects.exists())

    def test_only_a_confirmed_address_with_permission(self):
        state = self.begin(self.resa)["state"]
        for extra in ({"sure": False}, {"scope": ""}):
            self.assertEqual(self.finish(self.resa, state, **extra).status_code, 400, extra)
        self.assertFalse(MailAccount.objects.exists())

    def test_taken_back_at_google(self):
        self.finish(self.resa, self.begin(self.resa)["state"])
        gone = HTTPError(google.TOKENS, 400, "", {}, io.BytesIO(b'{"error": "invalid_grant"}'))
        with patch("inbox.google.call", side_effect=gone):
            r = self.as_(self.resa).get("/api/mail/list/")
        self.assertEqual((r.status_code, r.data["code"]), (409, "reconnect"))
        self.assertTrue(MailAccount.objects.get(user=self.resa).broken)

    def test_the_way_back(self):
        web, app = self.begin(self.resa)["state"], self.begin(self.resa, app=True)["state"]
        r = self.client.get("/api/mail/google/back/", {"code": "a&b", "state": web})
        self.assertEqual(r.status_code, 302)
        self.assertTrue(r["Location"].startswith("/mail?") and "code=a%26b" in r["Location"])
        self.assertContains(self.client.get("/api/mail/google/back/", {"code": "c", "state": app}), "staffmanagement://mail?")
        self.assertIn("refused=1", self.client.get("/api/mail/google/back/", {"error": "access_denied", "state": web})["Location"])
        self.assertEqual(self.client.get("/api/mail/google/back/", {"code": "c", "state": "x"}).status_code, 400)

    @override_settings(GOOGLE_CLIENT_ID="")
    def test_not_offered_without_a_client(self):
        self.assertFalse(self.as_(self.resa).get("/api/mail/").data["google"])
        self.assertEqual(self.as_(self.resa).post("/api/mail/google/").status_code, 400)


class FindTheServer(APITestCase):
    """Which servers are tried for an address, in which order, and with what password."""

    def tries(self, address, receives=(), works=(), refuses=(), at=None, server=""):
        log = []

        def dial(host, address, password="", **kwargs):
            log.append((host, password))
            if host in works:
                return FakeServer()
            raise box.MailProblem("refused" if host in refuses else "unreachable", "No.")

        with patch("inbox.servers.receivers", return_value=list(receives)), patch("inbox.servers.public_address", side_effect=at or (lambda host: host)), patch("inbox.box.dial", side_effect=dial):
            try:
                return box.connect(address, "ab cd", server), log
            except box.MailProblem as e:
                return e, log

    def test_gmail(self):
        found, log = self.tries("a@gmail.com", works=["imap.gmail.com"])
        self.assertEqual((found, log), (("imap.gmail.com", "smtp.gmail.com", False), [("imap.gmail.com", "abcd")]))
        self.assertIn("app password", self.tries("a@gmail.com", refuses=["imap.gmail.com"])[0].detail)

    def test_webmail_of_a_web_host(self):
        found, log = self.tries("a@firm.example", ["firm.example"], works=["mail.firm.example"])
        self.assertEqual((found, log), (("mail.firm.example", "mail.firm.example", False), [("mail.firm.example", "ab cd")]))

    def test_a_domain_with_google_and_webmail(self):
        found, log = self.tries("a@firm.example", ["smtp.google.com"], works=["mail.firm.example"], refuses=["imap.gmail.com"])
        self.assertEqual(found, ("mail.firm.example", "mail.firm.example", True))  # and new mail goes to Google
        self.assertEqual([h for h, _ in log], ["imap.gmail.com", "mail.firm.example"])

    def test_a_wrong_password_names_both_ways(self):
        said = self.tries("a@firm.example", ["smtp.google.com"], refuses=["imap.gmail.com", "mail.firm.example"])[0].detail
        self.assertIn("webmail page", said)
        self.assertIn("Google", said)

    def test_the_same_server_is_asked_once(self):
        _, log = self.tries("a@firm.example", ["firm.example"], refuses=["mail.firm.example"], at=lambda host: "203.0.113.1")
        self.assertEqual(len(log), 1)

    def test_microsoft_and_unknown(self):
        self.assertIn("Microsoft", self.tries("a@outlook.com")[0].detail)
        self.assertEqual(self.tries("a@firm.example")[0].code, "unreachable")

    def test_a_server_written_by_hand(self):
        found, log = self.tries("a@firm.example", server="box.host.example", works=["box.host.example"])
        self.assertEqual((found[0], [h for h, _ in log]), ("box.host.example", ["box.host.example"]))

    def test_never_the_inner_network(self):
        for inner in ("127.0.0.1", "10.0.0.5", "169.254.169.254", "::1"):
            with patch("inbox.servers.socket.getaddrinfo", return_value=[(0, 0, 0, "", (inner, 993))]), patch("inbox.box.socket.create_connection") as wire:
                self.assertIsNone(servers.public_address("mail.firm.example"))
                self.assertRaises(OSError, box.open_socket, "mail.firm.example", 993, 5)
                self.assertFalse(wire.called)
        for bad in ("localhost", "127.0.0.1", "a b.example", "http://x.example", "x.example:22", "x.example/a"):
            self.assertIsNone(servers.NAME.fullmatch(bad), bad)
