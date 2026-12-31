"""Password guessing protection, and three ways back in after a forgotten password:
a code by email, by SMS, or from an authenticator app."""
import base64
import hashlib
import hmac
import logging
import math
import secrets
import struct
import time
import urllib.parse
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.backends import ModelBackend
from django.contrib.auth.hashers import check_password, make_password
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from rest_framework_simplejwt.tokens import RefreshToken

from . import mail
from .models import ResetCode, User

log = logging.getLogger(__name__)

MAX_FAILURES, LOCK_SECONDS = 10, 15 * 60
CODE_MINUTES, CODE_TRIES, CODES_PER_HOUR = 10, 5, 5


def find(typed):
    """The person behind what was typed. Owners and administrators have a username, everyone else their email."""
    typed = str(typed or "").strip().lower()[:254]
    if not typed:
        return None
    user = User.objects.filter(**{"email" if "@" in typed else "username": typed}).select_related("company").first()
    return user if user and user.signs_in_with == typed else None


def _key(user, typed=""):
    """Wrong passwords count per person. Names without an account count too, so the answers do not differ."""
    return f"login-failures:{user.pk}" if user else "login-failures:" + hashlib.sha256(str(typed).strip().lower().encode()).hexdigest()


def is_locked(user, typed=""):
    return cache.get(_key(user, typed), 0) >= MAX_FAILURES


class LockingBackend(ModelBackend):
    """After ten wrong passwords an account rests for 15 minutes, in the app and in /admin/."""

    def authenticate(self, request, username=None, password=None, **kwargs):
        if not username or password is None:
            return None
        user = find(username)
        if is_locked(user, username):
            return None
        if user is None:
            User().set_password(password)  # takes as long as for a real account
        elif user.check_password(password) and self.user_can_authenticate(user):
            cache.delete(_key(user))
            return user
        key = _key(user, username)
        cache.add(key, 0, LOCK_SECONDS)
        try:
            cache.incr(key)
        except ValueError:
            pass  # expired in between
        return None


# --- SMS ---


def _provider(phone):
    """Sparrow SMS reaches Nepal, Twilio the rest of the world."""
    if not phone:
        return None
    if not phone.startswith("+") or phone.startswith("+977"):
        return "sparrow" if settings.SPARROW_SMS_TOKEN and settings.SPARROW_SMS_FROM else None
    return "twilio" if settings.TWILIO_SID and settings.TWILIO_TOKEN and settings.TWILIO_FROM else None


def sms_ready():
    return bool(_provider("98") or _provider("+1"))


def send_sms(phone, text):
    from . import jobs, tasks

    jobs.run(tasks.send_sms, phone, text)


def sms_now(phone, text):
    """True when the SMS service took it."""
    if _provider(phone) == "twilio":
        door = base64.b64encode(f"{settings.TWILIO_SID}:{settings.TWILIO_TOKEN}".encode()).decode()
        wish = urllib.request.Request(
            f"https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_SID}/Messages.json",
            urllib.parse.urlencode({"To": phone, "From": settings.TWILIO_FROM, "Body": text}).encode(),
            {"Authorization": f"Basic {door}"},
        )
    else:
        wish = urllib.request.Request("https://api.sparrowsms.com/v2/sms/", urllib.parse.urlencode({
            "token": settings.SPARROW_SMS_TOKEN, "from": settings.SPARROW_SMS_FROM, "to": phone.removeprefix("+977"), "text": text,
        }).encode())

    try:
        urllib.request.urlopen(wish, timeout=10).close()
    except Exception as e:
        log.error("SMS could not be sent: %s", type(e).__name__)
        return False
    return True


SMS_TEXT = {
    "en": "{code} is your Staff Management System code. It works for 10 minutes. Never share it.",
    "ne": "तपाईंको Staff Management System कोड {code} हो। १० मिनेटसम्म चल्छ। कसैलाई नदिनुहोस्।",
}


def too_many(typed):
    """Minutes to wait after five codes in an hour, else None. Counts what was typed, so it says nothing about accounts."""
    key = "forgot:" + hashlib.sha256(typed.strip().lower().encode()).hexdigest()
    now = timezone.now().timestamp()
    asked = [t for t in cache.get(key, []) if t > now - 3600]
    if len(asked) >= CODES_PER_HOUR:
        return max(1, math.ceil((asked[0] + 3600 - now) / 60))
    cache.set(key, [*asked, now], 3600)
    return None


def forgot(user):
    """Says nothing about whether there is an account."""
    if user is None or not user.is_active:
        return
    if user.email_verified and mail.ready():
        hour_ago = timezone.now() - timedelta(hours=1)
        if user.reset_codes.filter(created_at__gte=hour_ago).count() < 2 * CODES_PER_HOUR:  # too_many() is what people meet
            mail.later(user.email, "reset", user.language, code=new_code(user), name=user.name, who=mail.person(user))
    elif _provider(user.phone):
        hour_ago = timezone.now() - timedelta(hours=1)
        if user.reset_codes.filter(created_at__gte=hour_ago).count() < 2 * CODES_PER_HOUR:  # too_many() is what people meet
            send_sms(user.phone, SMS_TEXT[user.language].format(code=new_code(user)))


def new_code(user):
    code = f"{secrets.randbelow(10**6):06d}"
    ResetCode.objects.create(user=user, code_hash=make_password(code))
    return code


def use_code(user, code):
    """The user, if this is their newest code or one from their authenticator app."""
    if user is None:
        return None
    with transaction.atomic():
        entry = (
            ResetCode.objects.select_for_update()
            .filter(
                user=user, user__is_active=True,
                created_at__gte=timezone.now() - timedelta(minutes=CODE_MINUTES),
            )
            .order_by("-created_at").first()
        )
        if entry and not entry.used and entry.tries < CODE_TRIES:
            entry.tries += 1
            entry.save(update_fields=["tries"])
            if check_password(code, entry.code_hash):
                return entry.user
    if not user.is_active or not user.totp_on:
        return None
    # Few tries a day, because these codes alone open the account.
    key = f"totp-tries:{user.pk}"
    cache.add(key, 0, 24 * 3600)
    try:
        tries = cache.incr(key)
    except ValueError:
        return None  # expired in between: try again
    if tries > TOTP_TRIES_PER_DAY or not check_totp(user, code):
        return None
    cache.delete(key)
    return user


# --- Authenticator app (RFC 6238: SHA-1, 6 digits, 30 seconds, as every such app expects) ---

TOTP_TRIES_PER_DAY = 10


def new_totp_secret():
    return base64.b32encode(secrets.token_bytes(20)).decode()


def totp(secret, step):
    digest = hmac.new(base64.b32decode(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    at = digest[-1] & 15
    return f"{(struct.unpack('>I', digest[at:at + 4])[0] & 0x7FFFFFFF) % 10**6:06d}"


def check_totp(user, code):
    """Allows a clock that is half a minute off. The same code never works twice."""
    now = int(time.time()) // 30
    for step in (now - 1, now, now + 1):
        if hmac.compare_digest(totp(user.totp_secret, step).encode(), code.encode()):
            # The database decides, so two requests at once cannot both win.
            return bool(User.objects.filter(pk=user.pk, totp_last__lt=step).update(totp_last=step))
    return False


def totp_link(user):
    label = urllib.parse.quote(f"Staff Management System:{user.signs_in_with}")
    return f"otpauth://totp/{label}?secret={user.totp_secret}&issuer=Staff%20Management%20System"


def open_session(user):
    return RefreshToken.for_user(user)


def set_password(user, password):
    """A new password signs out every other device (see CHECK_REVOKE_TOKEN)."""
    user.set_password(password)
    user.save(update_fields=["password"])
    user.reset_codes.update(used=True)
    cache.delete(_key(user))
    if user.email_verified and mail.ready():
        mail.later(user.email, "password", user.language, name=user.name, who=mail.person(user))
