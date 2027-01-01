"""Background tasks. All of them are safe to retry."""
import logging
from datetime import timedelta

from celery import shared_task, signals
from django.conf import settings
from django.core.management import call_command
from django.db import close_old_connections
from django.utils import timezone

log = logging.getLogger(__name__)
CODE_WAITS = (3, 15, 45)  # seconds; someone is looking at the screen
MAIL_WAITS = (10, 60, 600, 3600)
SMS_WAITS = (3, 20)
PUSH_WAITS = (5, 60)


@signals.task_prerun.connect
@signals.task_postrun.connect
def fresh_connection(**kwargs):
    """Drop stale database connections before and after a task."""
    if not settings.CELERY_TASK_ALWAYS_EAGER:
        close_old_connections()


def again(task, waits):
    """Delay before the next retry, or None when out of retries."""
    done = task.request.retries
    return waits[done] if done < len(waits) else None


@shared_task(bind=True, max_retries=None)
def send_mail(self, args, words, mark=None):
    """`mark` identifies the code or invitation whose delivery status is updated."""
    from . import mail
    from .models import EmailCode, Invitation

    result = mail.attempt(*args, **words)
    kind, key = mark or (None, None)
    pause = again(self, CODE_WAITS if kind == "code" else MAIL_WAITS)
    if result == "later" and pause is not None:
        raise self.retry(countdown=pause)
    if kind == "invitation" and result == "sent":
        Invitation.objects.filter(fingerprint=key).update(delivered=True)
    if kind == "code" and result != "sent":
        EmailCode.objects.filter(pk=key).delete()  # an email that never left does not count as one of the five


@shared_task(bind=True, max_retries=None)
def send_sms(self, phone, text):
    from . import accounts

    pause = again(self, SMS_WAITS)
    if not accounts.sms_now(phone, text) and pause is not None:
        raise self.retry(countdown=pause)


@shared_task(bind=True, max_retries=None)
def send_push(self, messages):
    from . import notify

    pause = again(self, PUSH_WAITS)
    if not notify._send_all(messages) and pause is not None:
        raise self.retry(countdown=pause)


@shared_task(bind=True, max_retries=None)
def send_browser(self, device, payload, seconds):
    from . import webpush
    from .models import WebDevice

    found = WebDevice.objects.filter(pk=device).first()
    pause = again(self, PUSH_WAITS)
    if found and not webpush.send(found, payload, seconds) and pause is not None:
        raise self.retry(countdown=pause)


@shared_task(bind=True, max_retries=None)
def send_phone(self, device, data, seconds):
    from . import firebase
    from .models import PushDevice

    found = PushDevice.objects.filter(pk=device).first()
    pause = again(self, PUSH_WAITS)
    # A call is over by the time of the second retry.
    if found and not firebase.send(found, data, seconds) and pause is not None and pause < seconds:
        raise self.retry(countdown=pause)


# --- By the clock (CELERY_BEAT_SCHEDULE) ---


@shared_task
def tidy():
    """Nightly cleanup of old codes and expired tokens."""
    from .models import EmailCode, ResetCode

    old = timezone.now() - timedelta(days=2)
    EmailCode.objects.filter(created_at__lt=old).delete()
    ResetCode.objects.filter(created_at__lt=old).delete()
    call_command("flushexpiredtokens")


