from celery import shared_task
from django.utils import timezone


@shared_task
def look():
    """Every two minutes, see CELERY_BEAT_SCHEDULE. Each mailbox on its own, so a slow one does not hold up the others."""
    from core import jobs, rest

    from .models import MailAccount

    if rest.pausing("mail"):
        return
    for pk in MailAccount.objects.filter(broken=False, user__is_active=True).values_list("pk", flat=True):
        jobs.run(look_one, pk, expires=110)
    rest.done("mail")


@shared_task
def look_one(pk):
    from core.live import tell
    from core.notify import notify

    from . import box
    from .models import MailAccount

    account = MailAccount.objects.select_related("user__company").filter(pk=pk, broken=False).first()
    if not account:
        return
    try:
        found = box.news(account)
    except box.MailProblem as e:
        if e.code in ("refused", "reconnect"):
            MailAccount.objects.filter(pk=pk).update(broken=True, checked_at=timezone.now())
            tell(account.user_id, {"type": "mail"})
        return
    MailAccount.objects.filter(pk=pk).update(last_uid=account.last_uid, validity=account.validity, checked_at=timezone.now())
    if not found:
        return
    tell(account.user_id, {"type": "mail"})
    first = found[0]
    name = first["from"]["name"] or first["from"]["address"]
    if len(found) > 1:
        name = f"{name} +{len(found) - 1}"
    notify([account.user], "mail_new", name=name[:80], title=first["subject"][:120], mail=first["uid"])
