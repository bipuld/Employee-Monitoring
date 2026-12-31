from django.db import models

from core.models import User


class MailAccount(models.Model):
    """The company mailbox of one person. No email is stored here, and nobody else, not even the owner, can open it."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="mailbox")
    address = models.EmailField()
    secret = models.TextField()  # encrypted, see box.py
    last_uid = models.PositiveBigIntegerField(default=0)  # everything up to here was announced
    validity = models.PositiveBigIntegerField(default=0)
    broken = models.BooleanField(default=False)  # the password is no longer accepted
    checked_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
