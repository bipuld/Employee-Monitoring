from django.apps import AppConfig
from django.db.models.signals import post_save


def person_changed(sender, instance, created, **kwargs):
    if not created and not instance.is_active:
        from . import box
        from .models import MailAccount

        if MailAccount.objects.filter(user=instance).delete()[0]:
            box.forget(instance.pk)


def company_changed(sender, instance, created, **kwargs):
    """Delete saved mailboxes when the company's mail domain changes."""
    if not created:
        from . import box
        from .models import MailAccount

        rows = MailAccount.objects.filter(user__company=instance)
        old = rows.exclude(address__endswith=f"@{instance.email_domain}") if instance.email_domain else rows
        for pk in list(old.values_list("user", flat=True)):
            box.forget(pk)
        old.delete()


class InboxConfig(AppConfig):
    name = "inbox"

    def ready(self):
        from core.models import Company, User

        post_save.connect(person_changed, sender=User, dispatch_uid="inbox-person")
        post_save.connect(company_changed, sender=Company, dispatch_uid="inbox-company")
