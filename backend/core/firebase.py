"""Messages to Android phones through Firebase Cloud Messaging (HTTP v1).

The only way to reach a phone that sleeps with the app closed. FIREBASE_KEY holds the JSON key of a
service account of the Firebase project. Without it, phones hear of things only while the app runs.
"""
import json
import logging
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from functools import lru_cache

import jwt
from django.conf import settings

log = logging.getLogger(__name__)
TOKEN_URL = "https://oauth2.googleapis.com/token"
SEND_URL = "https://fcm.googleapis.com/v1/projects/{}/messages:send"
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_lock = threading.Lock()
_pass = {"value": "", "until": 0.0}


@lru_cache(maxsize=2)
def _read(text):
    try:
        key = json.loads(text)
        return key if all(key.get(k) for k in ("project_id", "client_email", "private_key")) else None
    except (ValueError, AttributeError):
        return None


def account():
    """The service account, or None without a usable key."""
    if not settings.FIREBASE_KEY:
        return None
    key = _read(settings.FIREBASE_KEY)
    if key is None:
        log.error("FIREBASE_KEY is not the JSON key of a Firebase service account.")
    return key


def ready():
    return account() is not None


def _access(key):
    """Access token for Google, kept until shortly before it ends."""
    with _lock:
        now = time.time()
        if _pass["until"] < now:
            claim = {"iss": key["client_email"], "scope": SCOPE, "aud": TOKEN_URL, "iat": int(now), "exp": int(now) + 3600}
            form = {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": jwt.encode(claim, key["private_key"], algorithm="RS256")}
            with urllib.request.urlopen(urllib.request.Request(TOKEN_URL, urllib.parse.urlencode(form).encode()), timeout=10) as r:
                got = json.load(r)
            _pass.update(value=got["access_token"], until=now + int(got.get("expires_in", 3600)) - 300)
        return _pass["value"]


def send(device, data, seconds):
    """Return False if the message should be retried."""
    key = account()
    if key is None:
        return True
    message = {"token": device.token, "data": {k: str(v) for k, v in data.items()}, "android": {"priority": "HIGH", "ttl": f"{seconds}s"}}
    try:
        wish = urllib.request.Request(
            SEND_URL.format(urllib.parse.quote(key["project_id"], safe="")), json.dumps({"message": message}).encode(),
            {"Authorization": f"Bearer {_access(key)}", "Content-Type": "application/json"},
        )
        urllib.request.urlopen(wish, timeout=10).close()
    except urllib.error.HTTPError as e:
        if e.code == 404:  # the app was removed from this phone
            device.delete()
            return True
        if e.code == 401:
            _pass["until"] = 0.0
        log.warning("Firebase refused a message: HTTP %s", e.code)
        return e.code not in (401, 429) and e.code < 500
    except (OSError, ValueError, KeyError) as e:
        log.warning("Firebase could not be reached: %s", type(e).__name__)
        return False
    return True
