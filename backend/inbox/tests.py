import imaplib
from email.message import EmailMessage
from unittest.mock import patch

from django.core.cache import cache
from rest_framework.test import APIClient, APITestCase

from core.models import Company, Notification, User

from . import box, tasks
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
        return self.as_(user).post("/api/mail/", {"address": user.email, "password": "abcd efgh ijkl mnop", **body}, format="json")

    def test_only_the_company_domain_can_be_connected(self):
        self.assertEqual(self.as_(self.resa).get("/api/mail/").data["address"], "resa@office.example")
        self.assertEqual(self.connect(address="resa@gmail.com").status_code, 400)
        self.assertEqual(self.connect(address="x@evil-office.example").status_code, 400)
        self.assertEqual(MailAccount.objects.count(), 0)
        self.assertTrue(self.connect().data["connected"])

    def test_the_password_is_not_readable_and_not_given_back(self):
        r = self.connect()
        row = MailAccount.objects.get()
        self.assertNotIn("abcd", row.secret + str(r.data))
        self.assertEqual(box.unseal(row.secret), "abcdefghijklmnop")

    def test_a_wrong_password_is_not_kept(self):
        with patch("inbox.box.dial", side_effect=box.MailProblem("refused", "No.")):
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
        with patch("inbox.box.smtplib.SMTP_SSL") as smtp:
            server = smtp.return_value.__enter__.return_value
            server.send_message.return_value = {}
            r = self.as_(self.resa).post("/api/mail/send/", {"to": ["desk@airline.example"], "subject": "Re: Fare\r\nBcc: x@y.example", "text": "Please book.", "folder": "inbox", "uid": 1}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        m = server.send_message.call_args[0][0]
        self.assertEqual((m["From"], m["In-Reply-To"], m["Bcc"]), ("Resa <resa@office.example>", "<one@airline.example>", None))
        self.assertEqual(self.as_(self.resa).post("/api/mail/send/", {"to": ["nobody"], "text": "x"}, format="json").status_code, 400)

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

    def test_leaving_or_another_domain_removes_the_password(self):
        self.connect()
        self.connect(self.owner)
        self.resa.is_active = False
        self.resa.save(update_fields=["is_active"])
        self.assertEqual(MailAccount.objects.get().user, self.owner)
        self.assertEqual(self.as_(self.owner).patch("/api/company/", {"email_domain": "@New.Example"}, format="json").data["email_domain"], "new.example")
        self.assertEqual(MailAccount.objects.count(), 0)

    def test_the_domain_is_set_by_the_owner_and_never_a_public_one(self):
        self.assertEqual(self.as_(self.resa).patch("/api/company/", {"email_domain": "x.example"}, format="json").status_code, 403)
        for bad in ("gmail.com", "localhost", "10.0.0.1", "a b.com", "-x.com"):
            self.assertEqual(self.as_(self.owner).patch("/api/company/", {"email_domain": bad}, format="json").status_code, 400, bad)

    def test_our_own_host_must_be_public(self):
        self.company.mail_provider = "own"
        with patch("inbox.box.socket.getaddrinfo", return_value=[(0, 0, 0, "", ("192.168.1.5", 993))]), self.assertRaises(box.MailProblem):
            box.hosts(self.company)
