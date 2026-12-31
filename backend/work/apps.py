from django.apps import AppConfig
from django.db.models.signals import post_save


def person_changed(sender, instance, created, raw=False, update_fields=None, **kwargs):
    """Keep group tasks in sync when a user joins or leaves."""
    from core.cache import changed

    from . import services

    if raw or not instance.company_id:
        return
    changed(instance.company_id)
    if created and instance.is_active:
        services.person_joined(instance)
    elif not instance.is_active and (update_fields is None or "is_active" in update_fields):
        services.person_left(instance)


class WorkConfig(AppConfig):
    name = "work"

    def ready(self):
        from core.models import User

        post_save.connect(person_changed, sender=User, dispatch_uid="work-person")
