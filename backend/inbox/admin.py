from django.contrib import admin, messages
from unfold.admin import ModelAdmin
from unfold.decorators import display

from core.panel import ReadOnly

from . import box
from .models import MailAccount


@admin.register(MailAccount)
class MailAccountAdmin(ReadOnly, ModelAdmin):
    """Who has connected a mailbox. Nobody can open it from here, and the saved password is never shown."""

    list_display = ["user", "address", "state", "checked_at", "created_at"]
    list_select_related = ["user"]
    search_fields = ["user__name", "address"]
    fields = ["user", "address", "broken", "checked_at", "created_at"]
    actions = ["disconnect"]

    @display(description="State", label={"ok": "success", "broken": "danger"})
    def state(self, account):
        return ("broken", "Password refused") if account.broken else ("ok", "Connected")

    def has_disconnect_permission(self, request):
        return request.user.is_superuser

    @admin.action(description="Disconnect the mailboxes", permissions=["disconnect"])
    def disconnect(self, request, rows):
        for account in rows:
            box.forget(account.user_id)
            account.delete()
        messages.success(request, "Disconnected. Their owners can connect them again.")
