"""Sends the email of a mailbox over the web, where the host blocks the ports for mail (Render's free plan).

It goes through the Brevo account that also sends the invitations. The own address is only the sender when
its domain is authenticated at Brevo and the address is proven to belong to the user. Otherwise the email comes from
the address of the system, with the name of the person, and answers go to their own address.
"""
import base64
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from email.utils import getaddresses, parseaddr

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone

from core.mail import _reason

from .box import MailProblem

log = logging.getLogger(__name__)
API, TIMEOUT = "https://api.brevo.com/v3", 25


def ready():
    return bool(settings.BREVO_API_KEY)


def call(path, body=None, timeout=TIMEOUT):
    ask = urllib.request.Request(API + path, json.dumps(body).encode() if body else None, {
        "api-key": settings.BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "staff-management",
    })
    with urllib.request.urlopen(ask, timeout=timeout) as answer:
        return json.loads(answer.read() or b"{}")


def authenticated(domain):
    """Whether Brevo may send for this domain. Asked again every ten minutes."""
    key = f"relay-domain:{domain}"
    known = cache.get(key)
    if known is None:
        try:
            known = bool(call(f"/senders/domains/{urllib.parse.quote(domain)}", timeout=6).get("authenticated"))
        except (OSError, ValueError, AttributeError):  # an unknown domain is a 404
            known = False
        cache.set(key, known, 600)
    return known


def own_sender(account):
    """A mailbox on a server of somebody's own proves no address, so the confirmed one of the user has to be the same."""
    user = account.user
    return user.email_verified and (user.email or "").lower() == account.address.lower() and authenticated(account.address.rpartition("@")[2].lower())


def count(company_id):
    """All companies share one Brevo account, so none can use up the emails of a day."""
    key = f"relay-count:{company_id}:{timezone.now():%Y-%m-%d}"
    cache.add(key, 0, 90_000)
    if cache.incr(key) > settings.RELAY_PER_DAY:
        raise MailProblem("limit", "Your company has reached the number of emails for today. Try again tomorrow, or send it from your webmail.")


def send(account, message):
    """Send, and return the address that the receiver sees."""
    user = account.user
    people = lambda name: [{"email": a} for _, a in getaddresses(message.get_all(name, [])) if a]  # noqa: E731
    address = account.address if own_sender(account) else parseaddr(settings.DEFAULT_FROM_EMAIL)[1]
    count(user.company_id)
    body = {
        "sender": {"name": user.name if address == account.address else f"{user.name}, {user.company.name}"[:70], "email": address},
        "replyTo": {"email": account.address, "name": user.name},
        "to": people("To"), "subject": str(message["Subject"]) or "(no subject)",
        "textContent": message.get_body(("plain",)).get_content(),
    }
    for name in ("cc", "bcc"):
        if found := people(name):
            body[name] = found
    if files := list(message.iter_attachments()):
        body["attachment"] = [{"name": f.get_filename() or "file", "content": base64.b64encode(f.get_payload(decode=True) or b"").decode()} for f in files]
    if message["In-Reply-To"]:
        body["headers"] = {"In-Reply-To": str(message["In-Reply-To"]), "References": str(message["References"])}
    try:
        call("/smtp/email", body)
    except urllib.error.HTTPError as e:
        code = e.code
        log.error("Relay: %s", _reason(e))
        if code in (402, 429):
            raise MailProblem("limit", "The sending service has reached its limit for now. Try again later.") from e
        if code in (401, 403):
            raise MailProblem("unreachable", "The sending service does not accept the key of this server. Tell the person who runs it.") from e
        raise MailProblem("recipient", "The sending service did not accept this email. Check the addresses and the files.") from e
    except (OSError, ValueError) as e:
        raise MailProblem("unreachable", "The email was not sent. Try again in a minute.") from e
    return address
