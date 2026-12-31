from django.contrib import admin, messages
from unfold.admin import ModelAdmin
from unfold.decorators import display

from core.panel import ReadOnly

from . import box
from .models import MailAccount


@admin.register(MailAccount)
class MailAccountAdmin(ReadOnly, ModelAdmin):
    """Connected mailboxes, status only. Passwords are never shown."""

    list_display = ["user", "company", "address", "imap_host", "kind", "state", "checked_at", "created_at"]
    list_select_related = ["user__company"]
    list_filter = ["user__company"]
    search_fields = ["user__name", "address"]
    fields = ["user", "address", "imap_host", "kind", "broken", "checked_at", "created_at"]
    actions = ["disconnect"]

    @display(description="Company", ordering="user__company__name")
    def company(self, account):
        return account.user.company

    @display(description="State", label={"ok": "success", "broken": "danger"})
    def state(self, account):
        return ("broken", "Has to connect again") if account.broken else ("ok", "Connected")

    def has_disconnect_permission(self, request):
        return request.user.is_superuser

    @admin.action(description="Disconnect the mailboxes", permissions=["disconnect"])
    def disconnect(self, request, rows):
        for account in rows:
            box.forget(account.user_id)
            account.delete()
        messages.success(request, "Disconnected. Their owners can connect them again.")
