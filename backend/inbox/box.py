"""Mail client for company mailboxes (IMAP and SMTP). Emails are not stored."""
import base64
import imaplib
import mimetypes
import re
import smtplib
import socket
import ssl
import threading
import time
from contextlib import contextmanager
from email import message_from_bytes, policy
from email.message import EmailMessage
from email.utils import formataddr, formatdate, getaddresses, make_msgid, parseaddr, parsedate_to_datetime
from html import unescape

import nh3
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings
from django.core.cache import cache

from . import servers

PAGE, TIMEOUT, BIGGEST = 30, 20, 30 * 1024 * 1024
MOST_FILES = 10 * 1024 * 1024  # of one email that is sent
KEEP = 240  # seconds that a connection waits for the next request


class MailProblem(Exception):
    def __init__(self, code, detail):
        super().__init__(detail)
        self.code, self.detail = code, detail


# --- The password ---


def _lock():
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"mailbox").derive((settings.MAILBOX_KEY or settings.SECRET_KEY).encode())
    return Fernet(base64.urlsafe_b64encode(key))


def seal(password):
    return _lock().encrypt(password.encode()).decode()


def unseal(secret):
    try:
        return _lock().decrypt(secret.encode()).decode()
    except InvalidToken as e:
        raise MailProblem("reconnect", "Connect your mailbox again.") from e


# --- The connection ---


def open_socket(host, port, timeout):
    """Connect to the address that was checked. A second lookup by name could give another one."""
    address = servers.public_address(host)
    if not address:
        raise OSError(f"{host} is not a public mail server")
    return socket.create_connection((address, port), timeout)


class Imap(imaplib.IMAP4_SSL):
    def _create_socket(self, timeout):
        return self.ssl_context.wrap_socket(open_socket(self.host, self.port, timeout), server_hostname=self.host)


class SmtpSecure(smtplib.SMTP_SSL):
    def _get_socket(self, host, port, timeout):
        return self.context.wrap_socket(open_socket(host, port, timeout), server_hostname=self._host)


class Smtp(smtplib.SMTP):
    def _get_socket(self, host, port, timeout):
        return open_socket(host, port, timeout)


def bearer(address, token):
    """Answer for XOAUTH2. A second question from the server only carries the reason for a refusal."""
    return lambda question=None: "" if question else f"user={address}\1auth=Bearer {token}\1\1"


def dial(host, address, password="", token="", timeout=TIMEOUT):
    try:
        conn = Imap(host, servers.IMAP_PORT, ssl_context=ssl.create_default_context(), timeout=timeout)
    except (OSError, imaplib.IMAP4.error) as e:
        raise MailProblem("unreachable", "The mail server cannot be reached. Try again in a minute.") from e
    try:
        if token:
            conn.authenticate("XOAUTH2", lambda question: bearer(address, token)(question).encode())
        else:
            conn.login(address, password)
    except imaplib.IMAP4.error as e:
        hang_up(conn)
        if token:
            raise MailProblem("refused", "Google did not open this mailbox. The administrator of your Google Workspace may have to allow IMAP.") from e
        raise MailProblem("refused", "The mail server did not accept this address and password.") from e
    except (OSError, UnicodeError) as e:
        raise MailProblem("unreachable", "The mail server cannot be reached. Try again in a minute.") from e
    return conn


APP_PASSWORD = {
    "google": "Google does not take your usual password here. Press Continue with Google if you see it, or use an app password from your Google account.",
    "yahoo": "Yahoo does not take your usual password here. Make an app password in the security settings of your Yahoo account.",
    "icloud": "Apple does not take your usual password here. Make an app password at account.apple.com.",
}


def connect(address, password, server=""):
    """Try the servers an address can have. Gives the pair that worked, and whether new mail goes elsewhere."""
    domain = address.rpartition("@")[2]
    service, pairs = servers.places(domain)
    if server:
        pairs = [next((p for group in servers.KNOWN.values() for p in group if p[0] == server), (server, server))]
    refused, seen = set(), set()
    for imap, smtp in pairs:
        at = servers.public_address(imap)
        if not at or at in seen:  # one try for each server: too many wrong passwords would lock the mailbox
            continue
        seen.add(at)
        known = next((s for s, group in servers.KNOWN.items() if (imap, smtp) in group), "")
        try:
            # Google shows its app passwords in four groups.
            hang_up(dial(imap, address, password.replace(" ", "") if known == "google" else password, timeout=8))
        except MailProblem as e:
            if e.code == "refused":
                refused.add(known)
            continue
        return imap, smtp, bool(service) and known != service
    if service == "microsoft" and not server:
        raise MailProblem("refused", "Microsoft (Outlook, Hotmail, Microsoft 365) no longer lets other programs open a mailbox with a password.")
    if refused:
        webmail = "The email or the password is wrong. For webmail, use the same password as on the webmail page."
        raise MailProblem("refused", " ".join(([webmail] if refused - set(APP_PASSWORD) else []) + [APP_PASSWORD[s] for s in APP_PASSWORD if s in refused]))
    raise MailProblem("unreachable", f"No mail server was found for {server or domain}. Write the server name yourself, your web host can tell you.")


def hang_up(conn):
    try:
        conn.logout()
    except Exception:
        pass


_open, _guard = {}, threading.Lock()


class _Line:
    def __init__(self):
        self.lock, self.conn, self.used = threading.RLock(), None, 0


def forget(user_id):
    with _guard:
        line = _open.pop(user_id, None)
    if line and line.conn:
        hang_up(line.conn)


def key_of(account):
    if account.kind == "google":
        from . import google

        return {"token": google.access(account)}
    return {"password": unseal(account.secret)}


@contextmanager
def line_of(account):
    """Reuse one IMAP connection per user for a few minutes, since login is slow."""
    with _guard:
        line = _open.setdefault(account.user_id, _Line())
        idle = [k for k, v in _open.items() if v is not line and v.conn and time.monotonic() - v.used > KEEP]
    for other in idle:
        forget(other)
    with line.lock:
        if line.conn:
            try:
                if time.monotonic() - line.used > KEEP:
                    raise OSError
                line.conn.noop()
            except (OSError, imaplib.IMAP4.error):
                line.conn = None
        try:
            if line.conn is None:
                line.conn = dial(account.imap_host, account.address, **key_of(account))
            yield line.conn
            line.used = time.monotonic()
        except (OSError, imaplib.IMAP4.error) as e:
            line.conn = None
            raise MailProblem("unreachable", "The mail server does not answer. Try again in a minute.") from e


def ok(answer):
    status, data = answer
    if status != "OK":
        raise MailProblem("gone", "The mail server refused this. The email may have been moved.")
    return data


def quoted(name):
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'


FOLDER = re.compile(rb'\((?P<flags>[^)]*)\) (?:"[^"]*"|NIL) (?P<name>.+)$')
USUAL = {"sent": ("sent", "sent items", "sent messages", "inbox.sent"), "trash": ("trash", "deleted items", "bin", "inbox.trash")}


def folder(conn, kind):
    if kind == "inbox":
        return "INBOX"
    names = []
    for row in ok(conn.list()):
        if isinstance(row, bytes) and (m := FOLDER.match(row)):
            name = m["name"].decode("ascii", "replace").strip()
            name = name[1:-1].replace('\\"', '"') if name.startswith('"') else name
            if f"\\{kind}".encode() in m["flags"].lower():
                return name
            names.append(name)
    found = next((n for n in names if n.lower() in USUAL[kind]), None)
    if not found:
        raise MailProblem("gone", "This folder was not found in your mailbox.")
    return found


def enter(conn, kind, readonly=True):
    ok(conn.select(quoted(folder(conn, kind)), readonly=readonly))


# --- Reading ---


def text_of(value):
    return " ".join(str(value or "").split())


def who(value):
    return [{"name": text_of(n), "address": a} for n, a in getaddresses([str(value or "")]) if a]


def when(message):
    try:
        return parsedate_to_datetime(str(message["Date"])).isoformat()
    except (TypeError, ValueError):
        return None


def rows_of(data):
    """Split imaplib's flat response into one part per email."""
    rows = []
    for part in data:
        meta, literal = part if isinstance(part, tuple) else (part, b"")
        if not isinstance(meta, bytes):
            continue
        if re.match(rb"\d+ \(", meta):
            rows.append([b"", b""])
        if rows:
            rows[-1][0] += meta
            if re.search(rb"BODY\[[^\]]*\](?:<\d+>)? \{\d+\}$", meta):
                rows[-1][1] = literal
    return rows


def head(meta, header):
    message = message_from_bytes(header, policy=policy.default)
    uid = re.search(rb"UID (\d+)", meta)
    flags = (re.search(rb"FLAGS \(([^)]*)\)", meta) or [b"", b""])[1].lower()
    return {
        "uid": int(uid[1]) if uid else 0, "from": (who(message["From"]) or [{"name": "", "address": ""}])[0], "to": who(message["To"]),
        "subject": text_of(message["Subject"]), "date": when(message), "seen": b"\\seen" in flags, "star": b"\\flagged" in flags,
        "files": b'"attachment"' in meta.lower(),
    }


HEADERS = "(UID FLAGS BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)])"


def find(conn, words=""):
    if words:
        conn.literal = words.encode()
        data = ok(conn.uid("SEARCH", "CHARSET", "UTF-8", "TEXT"))
    else:
        data = ok(conn.uid("SEARCH", None, "ALL"))
    return sorted(int(n) for n in b" ".join(d for d in data if d).split())


def heads(conn, uids):
    if not uids:
        return []
    data = ok(conn.uid("FETCH", ",".join(map(str, uids)), HEADERS))
    return sorted((head(*r) for r in rows_of(data)), key=lambda m: -m["uid"])


def listing(account, kind, words="", before=0):
    with line_of(account) as conn:
        enter(conn, kind)
        uids = find(conn, words)
        uids = [u for u in uids if not before or u < before]
        page = uids[-PAGE:]
        return {"messages": heads(conn, page), "more": page[0] if len(uids) > PAGE else None}


def fetch(conn, uid):
    size = re.search(rb"RFC822\.SIZE (\d+)", b"".join(d for d in ok(conn.uid("FETCH", str(uid), "(RFC822.SIZE)")) if isinstance(d, bytes)))
    if not size:
        raise MailProblem("gone", "This email is no longer there.")
    if int(size[1]) > BIGGEST:
        raise MailProblem("big", "This email is too large to open here.")
    row = next(iter(rows_of(ok(conn.uid("FETCH", str(uid), "(UID FLAGS BODY.PEEK[])")))), None)
    if not row or not row[1]:
        raise MailProblem("gone", "This email is no longer there.")
    return row


def files_of(message):
    return [p for p in message.walk() if not p.is_multipart() and (p.get_content_disposition() == "attachment" or (p.get_filename() and p.get_content_maintype() != "text"))]


TAGS = nh3.ALLOWED_TAGS | {"font", "center"}
LOOK = {"style", "align", "valign", "width", "height", "bgcolor", "color", "border", "cellpadding", "cellspacing"}
ATTRIBUTES = {**nh3.ALLOWED_ATTRIBUTES, "*": LOOK | nh3.ALLOWED_ATTRIBUTES.get("*", set())}
TOP = (
    "<!doctype html><meta charset=utf-8><meta http-equiv=Content-Security-Policy content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:{pictures}\">"
    "<meta name=viewport content='width=device-width,initial-scale=1'><base target=_blank>"
    "<style>body{{margin:16px;font:15px/1.5 system-ui,sans-serif;color:#14171a;background:#fff;overflow-wrap:anywhere}}img{{max-width:100%;height:auto}}table{{max-width:100%}}a{{color:#2857cf}}</style>"
)


def content(part):
    try:
        return part.get_content()
    except (LookupError, ValueError, KeyError):
        return (part.get_payload(decode=True) or b"").decode("utf-8", "replace")


def plain(html):
    text = re.sub(r"(?is)<(script|style|head).*?</\1>", " ", html)
    text = re.sub(r"(?i)<br\s*/?>|</(p|div|tr|li|h\d)>", "\n", text)
    return re.sub(r"\n\s*\n+", "\n\n", unescape(re.sub(r"<[^>]+>", " ", text))).strip()


def body_of(message, pictures):
    """Safe HTML. Scripts and forms are taken out, and pictures from the internet, which tell the sender that
    the email was read, are only loaded when the reader asks for them."""
    rich, simple = message.get_body(("html",)), message.get_body(("plain",))
    text = content(simple) if simple else plain(content(rich)) if rich else ""
    if not rich:
        return text, "", False
    html = content(rich)
    inside = {(p.get("Content-ID") or "").strip(" <>"): p for p in message.walk() if p.get_content_maintype() == "image" and p.get("Content-ID")}

    def put(match):
        part = inside.get(unescape(match[1]))
        data = part.get_payload(decode=True) if part else None
        return f"data:{part.get_content_type()};base64,{base64.b64encode(data).decode()}" if data and len(data) < 3_000_000 and part.get_content_subtype() in ("png", "jpeg", "gif", "webp") else ""

    clean = nh3.clean(re.sub(r"cid:([^\"'\s>)]+)", put, html), tags=TAGS, attributes=ATTRIBUTES, url_schemes={"http", "https", "mailto", "tel", "data"}, link_rel="noopener noreferrer")
    remote = bool(re.search(r"(?i)<img[^>]+src=[\"']?https?:|url\(\s*[\"']?https?:", clean))
    return text, TOP.format(pictures=" https:" if pictures else "") + clean, remote


def read(account, kind, uid, pictures=False):
    with line_of(account) as conn:
        enter(conn, kind, readonly=False)
        meta, raw = fetch(conn, uid)
        conn.uid("STORE", str(uid), "+FLAGS.SILENT", "(\\Seen)")
    message = message_from_bytes(raw, policy=policy.default)
    text, html, remote = body_of(message, pictures)
    return {
        **head(meta, raw), "seen": True, "cc": who(message["Cc"]), "text": text[:200_000], "html": html, "remote": remote,
        "files": [{"n": i, "name": text_of(p.get_filename()) or "file", "size": len(p.get_payload(decode=True) or b""), "type": p.get_content_type()} for i, p in enumerate(files_of(message))],
    }


def file(account, kind, uid, n):
    with line_of(account) as conn:
        enter(conn, kind)
        found = files_of(message_from_bytes(fetch(conn, uid)[1], policy=policy.default))
    if n >= len(found):
        raise MailProblem("gone", "This file is no longer there.")
    return text_of(found[n].get_filename()) or "file", found[n].get_payload(decode=True) or b""


def mark(account, kind, uid, seen=None, star=None):
    with line_of(account) as conn:
        enter(conn, kind, readonly=False)
        for flag, value in (("\\Seen", seen), ("\\Flagged", star)):
            if value is not None:
                ok(conn.uid("STORE", str(uid), "+FLAGS.SILENT" if value else "-FLAGS.SILENT", f"({flag})"))


def throw_away(account, uid, kind="inbox"):
    """Move an email to the trash folder."""
    with line_of(account) as conn:
        bin_ = folder(conn, "trash")
        enter(conn, kind, readonly=False)
        if b"MOVE" in b" ".join(c.encode() if isinstance(c, str) else c for c in conn.capabilities).upper():
            ok(conn.uid("MOVE", str(uid), quoted(bin_)))
        else:
            ok(conn.uid("COPY", str(uid), quoted(bin_)))
            ok(conn.uid("STORE", str(uid), "+FLAGS.SILENT", "(\\Deleted)"))
            if b"UIDPLUS" in b" ".join(c.encode() if isinstance(c, str) else c for c in conn.capabilities).upper():
                ok(conn.uid("EXPUNGE", str(uid)))  # only this one, never others that were marked elsewhere


# --- Sending ---


class PortClosed(MailProblem):
    """The mail server cannot be reached for sending from here."""


def post_office(host):
    """Port 465, or 587 where the other one is closed."""
    closed = f"smtp-closed:{host}"
    nowhere = PortClosed("unreachable", "The email was not sent: this server cannot reach the sending port of your mail server. The free plan of Render blocks it.")
    if cache.get(closed):
        raise nowhere
    safe = ssl.create_default_context()
    try:
        return SmtpSecure(host, 465, context=safe, timeout=7)
    except (OSError, smtplib.SMTPException):
        try:
            server = Smtp(host, 587, timeout=7)
        except OSError as e:
            cache.set(closed, True, 1800)  # the next emails do not wait for it
            raise nowhere from e
        try:
            server.starttls(context=safe)  # never a password without encryption
        except Exception:
            server.close()
            raise
        return server


def send(account, to, cc, subject, text, about=None, bcc=(), files=(), forward=False):
    """Send from the mailbox. Returns the refused addresses and the sender that people see.

    `about` is the email that is answered, or whose files are passed on with `forward`. `files` are (name, bytes).
    """
    person = account.user
    message = EmailMessage(policy=policy.SMTP)
    message["From"] = formataddr((person.name, account.address))
    message["To"] = ", ".join(to)
    if cc:
        message["Cc"] = ", ".join(cc)
    if bcc:
        message["Bcc"] = ", ".join(bcc)  # taken out on the way, and kept in the own copy
    message["Subject"], message["Date"] = subject, formatdate(localtime=True)
    message["Message-ID"] = make_msgid(domain=account.address.rpartition("@")[2])
    files = list(files)
    if about:
        with line_of(account) as conn:
            enter(conn, about["folder"])
            old = message_from_bytes(fetch(conn, about["uid"])[1], policy=policy.default)
        if forward:
            files += [(part.get_filename() or "file", content(part)) for part in files_of(old)]
            if sum(len(data) for _, data in files) > MOST_FILES:
                raise MailProblem("big", "The files are larger than 10 MB together.")
        elif old["Message-ID"]:
            message["In-Reply-To"] = text_of(old["Message-ID"])
            message["References"] = text_of(f"{old['References'] or ''} {old['Message-ID']}")
    message.set_content(text)
    for name, data in files:
        kind = (mimetypes.guess_type(name)[0] or "application/octet-stream").split("/")
        message.add_attachment(data, maintype=kind[0], subtype=kind[1], filename=name)
    if account.kind == "google":
        from . import google

        google.send(account, message)
        return [], account.address
    refused, sender, relayed = {}, account.address, False
    try:
        with post_office(account.smtp_host) as server:
            server.login(account.address, unseal(account.secret))
            refused = server.send_message(message)
    except PortClosed:
        from . import relay

        if not relay.ready():
            raise
        sender, relayed = relay.send(account, message), True
    except smtplib.SMTPAuthenticationError as e:
        raise MailProblem("reconnect", "The mail server no longer accepts the password. Connect your mailbox again.") from e
    except smtplib.SMTPRecipientsRefused as e:
        raise MailProblem("recipient", "The mail server does not accept this recipient.") from e
    except (smtplib.SMTPException, OSError) as e:
        raise MailProblem("unreachable", "The email was not sent. Try again in a minute.") from e
    if relayed or not account.smtp_host.endswith(servers.KEEPS_SENT):
        try:
            with line_of(account) as conn:
                conn.append(quoted(folder(conn, "sent")), "(\\Seen)", None, message.as_bytes())
        except (MailProblem, imaplib.IMAP4.error, OSError):
            pass  # it was sent, only the copy is missing
    return sorted(refused), sender


# --- New email ---


def news(account):
    """New emails since the last check. The first check only stores the position."""
    with line_of(account) as conn:
        enter(conn, "inbox")
        validity = int((conn.response("UIDVALIDITY")[1] or [b"0"])[0] or 0)
        uids = find(conn)
        last = uids[-1] if uids else 0
        first = account.validity != validity
        fresh = [] if first else [u for u in uids if u > account.last_uid][-20:]
        found = [m for m in heads(conn, fresh) if not m["seen"] and m["from"]["address"].lower() != account.address.lower()]
    account.validity, account.last_uid = validity, last if first else max(last, account.last_uid)
    return found
