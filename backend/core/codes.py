"""Six-digit codes sent by email or SMS."""
import secrets

from django.utils.crypto import constant_time_compare, salted_hmac


def make():
    return f"{secrets.randbelow(10**6):06d}"


def hashed(code, owner):
    """Keyed hash of a code. Password hashing is too slow here, and SECRET_KEY already prevents guessing offline."""
    return salted_hmac("sms.code", f"{owner}:{code}", algorithm="sha256").hexdigest()


def matches(code, owner, saved):
    return constant_time_compare(hashed(str(code or "").strip(), owner), saved)
