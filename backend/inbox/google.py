"""Sign in with Google for company mailboxes, instead of an app password.

The owner of the mailbox agrees on Google's own page. Google then gives a key for this mailbox only
(the refresh token), which is kept encrypted like a password and which they can take back at any time.
"""
import base64
import binascii
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings
from django.core import signing

from .box import TIMEOUT, MailProblem, unseal

ASK, TOKENS, REVOKE = "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token", "https://oauth2.googleapis.com/revoke"
SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
MAIL = "https://mail.google.com/"  # the only permission that opens a mailbox over IMAP
SALT, MINUTES = "mail-google", 15

_passes = {}  # refresh token (encrypted) -> (access token, until)


def ready():
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def back_url(request):
    """The address Google returns to. It has to be registered in the Google console, letter by letter."""
    return (settings.PUBLIC_URL or request.build_absolute_uri("/").rstrip("/")) + "/api/mail/google/back/"


def ask_url(user, back, app, address=""):
    return f"{ASK}?" + urllib.parse.urlencode({
        "client_id": settings.GOOGLE_CLIENT_ID, "redirect_uri": back, "response_type": "code", "scope": f"openid email {MAIL}",
        "access_type": "offline", "prompt": "consent", "hd": user.company.email_domain, "state": signing.dumps([user.pk, bool(app)], salt=SALT),
        **({"login_hint": address} if address else {}),
    })


def read_state(state):
    """The user who began and whether it was in the phone app, or None."""
    try:
        return signing.loads(state, salt=SALT, max_age=MINUTES * 60)
    except signing.BadSignature:
        return None


def call(url, data, headers=None):
    ask = urllib.request.Request(url, data, {"User-Agent": "staff-management", **(headers or {})})
    with urllib.request.urlopen(ask, timeout=TIMEOUT) as answer:
        return json.loads(answer.read() or b"{}")


def tokens(**values):
    body = {"client_id": settings.GOOGLE_CLIENT_ID, "client_secret": settings.GOOGLE_CLIENT_SECRET, **values}
    try:
        return call(TOKENS, urllib.parse.urlencode(body).encode())
    except urllib.error.HTTPError as e:
        try:
            reason = json.loads(e.read()).get("error")
        except (ValueError, AttributeError):
            reason = ""
        if reason == "invalid_grant":
            raise MailProblem("reconnect", "Google no longer lets us open this mailbox. Connect it again.") from e
        raise MailProblem("unreachable", f"Google did not accept the request ({reason or e.code}).") from e
    except (OSError, ValueError) as e:
        raise MailProblem("unreachable", "Google cannot be reached. Try again in a minute.") from e


def finish(code, back):
    """Exchange the code for the mailbox address, the key to keep and the first access token."""
    found = tokens(code=code, redirect_uri=back, grant_type="authorization_code")
    if MAIL not in found.get("scope", "").split():
        raise MailProblem("refused", "Tick the box for Gmail on the page of Google, otherwise the mailbox stays closed.")
    try:
        # Straight from Google over TLS, so the signature needs no check of its own.
        part = found["id_token"].split(".")[1]
        who = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        address, sure = who["email"].lower(), who.get("email_verified")
        keep, access = found["refresh_token"], found["access_token"]
    except (KeyError, IndexError, AttributeError, ValueError, binascii.Error) as e:
        raise MailProblem("unreachable", "Google sent an unexpected answer. Try again.") from e
    if not sure:
        raise MailProblem("refused", "Google has not confirmed this address.")
    return address, keep, access


def access(account):
    """An access token, renewed about once an hour."""
    now = time.monotonic()
    token, until = _passes.get(account.secret, ("", 0))
    if now < until:
        return token
    found = tokens(refresh_token=unseal(account.secret), grant_type="refresh_token")
    for old in [k for k, (_, end) in list(_passes.items()) if end < now]:
        _passes.pop(old, None)
    _passes[account.secret] = found["access_token"], now + int(found.get("expires_in", 3600)) - 300
    return found["access_token"]


def send(account, message):
    """Send over the web, which also works where a host blocks the ports for mail."""
    raw = json.dumps({"raw": base64.urlsafe_b64encode(message.as_bytes()).decode()}).encode()
    try:
        call(SEND, raw, {"Authorization": f"Bearer {access(account)}", "Content-Type": "application/json"})
    except urllib.error.HTTPError as e:
        if e.code == 400:
            raise MailProblem("recipient", "Google does not accept this recipient.") from e
        if e.code == 401:
            _passes.pop(account.secret, None)
        raise MailProblem("unreachable", "Google did not send the email. Try again in a minute.") from e
    except (OSError, ValueError) as e:
        raise MailProblem("unreachable", "The email was not sent. Try again in a minute.") from e


def give_back(secret):
    """Tell Google that the key is no longer used. Best effort: the key is deleted here in any case."""
    _passes.pop(secret, None)
    try:
        call(REVOKE, urllib.parse.urlencode({"token": unseal(secret)}).encode())
    except (OSError, ValueError, MailProblem):
        pass
