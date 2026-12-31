from django.apps import AppConfig
from django.db.models.signals import post_save


def person_changed(sender, instance, created, **kwargs):
    if not created and not instance.is_active:
        from . import box
        from .models import MailAccount

        if MailAccount.objects.filter(user=instance).delete()[0]:
            box.forget(instance.pk)


class InboxConfig(AppConfig):
    name = "inbox"

    def ready(self):
        from core.models import User

        post_save.connect(person_changed, sender=User, dispatch_uid="inbox-person")
