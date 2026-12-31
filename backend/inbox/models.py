from django.db import models

from core.models import User


class MailAccount(models.Model):
    """Mailbox credentials of a user. Emails are not stored and nobody else has access."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="mailbox")
    address = models.EmailField()
    kind = models.CharField(max_length=8, default="password", choices=[("password", "Password"), ("google", "Google sign-in")])
    # Found from the address when the mailbox is connected, see servers.py.
    imap_host = models.CharField(max_length=253, default="imap.gmail.com")
    smtp_host = models.CharField(max_length=253, default="smtp.gmail.com")
    secret = models.TextField()  # the password or Google's refresh token, encrypted, see box.py
    last_uid = models.PositiveBigIntegerField(default=0)  # everything up to here was announced
    validity = models.PositiveBigIntegerField(default=0)
    broken = models.BooleanField(default=False)  # the password is no longer accepted
    checked_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
