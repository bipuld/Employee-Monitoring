"""Admin site. Private messages and emails are intentionally not registered."""
from datetime import timedelta

from django import forms
from django.contrib import admin, messages
from django.contrib.admin.models import LogEntry
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.contrib.auth.models import Group
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError as ApiError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from unfold.admin import ModelAdmin
from unfold.contrib.filters.admin import RangeDateTimeFilter
from unfold.decorators import action, display
from unfold.forms import AdminPasswordChangeForm, UserChangeForm, UserCreationForm
from unfold.widgets import UnfoldAdminEmailInputWidget, UnfoldAdminSelectWidget, UnfoldAdminTextInputWidget

from . import mail
from .invites import InvitationSerializer, post_invitation, waiting
from .models import Call, Company, Invitation, User
from .panel import ReadOnly, as_csv
from .serializers import CompanySerializer

admin.site.unregister(Group)
for model in (BlacklistedToken, OutstandingToken):
    if admin.site.is_registered(model):
        admin.site.unregister(model)


def ends_ownership(user, role, active):
    """Whether this change would leave a company without an active owner."""
    if not user.pk or not user.company_id or (role == User.Role.OWNER and active):
        return False
    owners = User.objects.filter(company=user.company_id, role=User.Role.OWNER, is_active=True)
    return owners.filter(pk=user.pk).exists() and not owners.exclude(pk=user.pk).exists()


class CompanyForm(forms.ModelForm):
    class Meta:
        model, fields = Company, ["name", "phone", "country", "time_zone", "email_domain", "mail_provider", "about", "accent", "website", "email", "address", "city", "latitude", "longitude"]

    def clean(self):
        """Apply the same validation as the portal settings."""
        data = super().clean()
        check = CompanySerializer(self.instance if self.instance.pk else None, data={k: v for k, v in data.items() if v is not None}, partial=True)
        if not check.is_valid():
            for field, problems in check.errors.items():
                self.add_error(field if field in self.fields else None, [str(p) for p in problems])
        else:
            data.update({k: v for k, v in check.validated_data.items() if k in data})
        return data


@admin.register(Company)
class CompanyAdmin(ModelAdmin):
    form = CompanyForm
    list_display = ["name", "phone", "country", "email_domain", "mail_provider", "staff"]
    search_fields = ["name"]
    fieldsets = [
        (None, {"fields": [("name", "phone"), ("about", "accent"), ("website", "email"), "address", ("country", "time_zone")]}),
        ("Office place", {"fields": ["city", ("latitude", "longitude")], "description": "For the weather and the calendar."}),
        ("Company email", {"fields": [("email_domain", "mail_provider")], "description": "Everyone with an address at this domain can open their own mailbox in the app. Another domain disconnects the old mailboxes."}),
    ]

    def get_queryset(self, request):
        return super().get_queryset(request).annotate(staff_all=Count("users", filter=Q(users__is_active=True)))

    @display(description="Staff", ordering="staff_all")
    def staff(self, company):
        return company.staff_all

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if not change and not request.user.company_id:
            request.user.company, request.user.role = obj, User.Role.OWNER
            request.user.save(update_fields=["company", "role"])
            messages.info(request, "You are now the owner of this company. The same sign-in opens the portal.")


class StaffForm(UserChangeForm):
    def clean(self):
        data = super().clean()
        if ends_ownership(self.instance, data.get("role", self.instance.role), data.get("is_active", self.instance.is_active)):
            raise forms.ValidationError("This is the only owner of the company. Make someone else the owner first.")
        if data.get("role", self.instance.role) != User.Role.OWNER and not data.get("is_staff") and not data.get("email"):
            self.add_error("email", "Staff sign in with their email.")
        return data


class OnlineFilter(admin.SimpleListFilter):
    title, parameter_name = "last seen", "seen"

    def lookups(self, request, model_admin):
        return [("now", "Last 15 minutes"), ("day", "Today or yesterday"), ("week", "Not for a week"), ("never", "Never")]

    def queryset(self, request, rows):
        now = timezone.now()
        match self.value():
            case "now":
                return rows.filter(last_seen__gte=now - timedelta(minutes=15))
            case "day":
                return rows.filter(last_seen__gte=now - timedelta(days=1))
            case "week":
                return rows.filter(last_seen__lt=now - timedelta(days=7))
            case "never":
                return rows.filter(last_seen=None)


@admin.register(User)
class UserAdmin(BaseUserAdmin, ModelAdmin):
    form, add_form, change_password_form = StaffForm, UserCreationForm, AdminPasswordChangeForm
    list_display = ["person", "signs_in_with", "job", "open_tasks", "late_tasks", "done_week", "account", "last_seen"]
    list_filter = ["role", "is_active", OnlineFilter, "is_staff", "company"]
    list_filter_submit = True
    search_fields = ["name", "username", "phone", "email"]
    ordering = ["name"]
    readonly_fields = ["last_login", "date_joined", "last_seen"]
    actions = ["open_accounts", "close_accounts", "sign_out", "test_email", "export"]
    fieldsets = [
        (None, {"fields": [("name", "phone"), ("username", "email"), "email_verified", "password"], "description": "Owners and administrators sign in with the username or the email, everyone else with the email."}),
        ("Work", {"fields": [("role", "company"), ("about", "language")]}),
        ("Access", {"fields": ["is_active", "is_staff", "is_superuser"], "description": "Active: may sign in to the portal and the app. Staff status and superuser status: may also open this control panel."}),
        ("Dates", {"fields": [("last_login", "date_joined", "last_seen")]}),
    ]
    add_fieldsets = [(None, {"classes": ["wide"], "fields": ["name", "username", "email", "phone", "role", "company", "password1", "password2"]})]

    def get_queryset(self, request):
        now, shown = timezone.now(), Q(tasks__private=False, tasks__removed=False)
        opened = shown & Q(tasks__status__in=["todo", "doing", "blocked"])
        return super().get_queryset(request).select_related("company").annotate(
            n_open=Count("tasks", filter=opened), n_late=Count("tasks", filter=opened & Q(tasks__due_at__lt=now)),
            n_done=Count("tasks", filter=shown & Q(tasks__status="done", tasks__done_at__gte=now - timedelta(days=7))),
        )

    def get_changeform_initial_data(self, request):
        return {"company": request.user.company_id, **super().get_changeform_initial_data(request)}

    def has_delete_permission(self, request, obj=None):
        """Deactivate instead of delete, to keep the history. Group tasks are released."""
        return False

    @display(description="Name", header=True, ordering="name")
    def person(self, user):
        return user.name, user.email or "No email", "".join(w[0] for w in user.name.split()[:2]).upper()

    @display(description="Role", ordering="role", label={"owner": "warning", "it_manager": "info"})
    def job(self, user):
        return user.role, user.get_role_display()

    @display(description="Open", ordering="n_open")
    def open_tasks(self, user):
        return user.n_open

    @display(description="Late", ordering="n_late")
    def late_tasks(self, user):
        return user.n_late

    @display(description="Done in 7 days", ordering="n_done")
    def done_week(self, user):
        return user.n_done

    @display(description="Account", ordering="is_active", label={"open": "success", "closed": "danger"})
    def account(self, user):
        return ("open", "Open") if user.is_active else ("closed", "Closed")

    def _switch(self, request, rows, on):
        done = 0
        for user in User.objects.filter(pk__in=rows.values("pk")).select_related("company"):
            if not on and (user == request.user or ends_ownership(user, user.role, False)):
                messages.warning(request, f"{user.name} was left open: {'this is you' if user == request.user else 'the only owner of the company'}.")
            elif user.is_active != on:
                user.is_active = on
                user.save(update_fields=["is_active"])  # one by one, so their group tasks and mailbox follow
                self.log_change(request, user, "Opened the account." if on else "Closed the account.")
                done += 1
        messages.success(request, f"{done} {'opened' if on else 'closed'}.")

    @admin.action(description="Open the accounts again", permissions=["change"])
    def open_accounts(self, request, rows):
        self._switch(request, rows, True)

    @admin.action(description="Close the accounts", permissions=["change"])
    def close_accounts(self, request, rows):
        self._switch(request, rows, False)

    @admin.action(description="Sign out on every device", permissions=["change"])
    def sign_out(self, request, rows):
        for token in OutstandingToken.objects.filter(user__in=rows.values("pk"), blacklistedtoken=None, expires_at__gt=timezone.now()):
            BlacklistedToken.objects.get_or_create(token=token)
        messages.success(request, "Done. An app that is open now closes within 30 minutes. To stop someone at once, close the account.")

    @admin.action(description="Send a test email", permissions=["change"])
    def test_email(self, request, rows):
        if not mail.ready():
            messages.error(request, "Email is not set up. The server needs BREVO_API_KEY and EMAIL_FROM.")
            return
        for user in rows[:3]:
            problems = []
            if not user.email:
                messages.warning(request, f"{user.name} has no email address.")
            elif mail.attempt(user.email, "test", user.language, problems=problems) == "sent":
                messages.success(request, f"Handed over to the mail service for {user.email}. If nothing arrives, look in the spam folder and in the log of the mail service.")
                if not user.email_verified:
                    messages.warning(request, f"The address of {user.name} is not confirmed, so password codes are not sent to it. Tick \"Email verified\" if it is right.")
            else:
                messages.error(request, f"Not sent to {user.email}: {problems[0]}")

    @admin.action(description="Save as a table (CSV)", permissions=["view"])
    def export(self, request, rows):
        return as_csv("staff", ["Name", "Username", "Phone", "Email", "Role", "Account", "Open", "Late", "Done in 7 days", "Last seen"], (
            [u.name, u.username or "", u.phone or "", u.email or "", u.get_role_display(), "Open" if u.is_active else "Closed", u.n_open, u.n_late, u.n_done, timezone.localtime(u.last_seen).strftime("%Y-%m-%d %H:%M") if u.last_seen else ""] for u in rows
        ))


class InviteForm(forms.ModelForm):
    request = None

    class Meta:
        model, fields = Invitation, ["name", "email", "phone", "role", "language"]
        widgets = {"name": UnfoldAdminTextInputWidget, "email": UnfoldAdminEmailInputWidget, "phone": UnfoldAdminTextInputWidget, "role": UnfoldAdminSelectWidget, "language": UnfoldAdminSelectWidget}

    def clean(self):
        data = super().clean()
        if self.errors:
            return data
        check = InvitationSerializer(data=data, context={"request": self.request})
        try:
            check.is_valid(raise_exception=True)
        except ApiError as e:
            for field, problems in e.detail.items():
                self.add_error(field if field in self.fields else None, [str(p) for p in problems])
            return data
        if waiting(self.request.user.company).filter(email=check.validated_data["email"]).exists():
            self.add_error("email", "This person is invited already. Send it again from the list.")
        return {**data, **check.validated_data}


@admin.register(Invitation)
class InvitationAdmin(ModelAdmin):
    form = InviteForm
    list_display = ["name", "email", "role", "sent_at", "state"]
    list_filter = ["role", ("sent_at", RangeDateTimeFilter)]
    list_filter_submit = True
    search_fields = ["name", "email"]
    actions = ["send_again"]

    def has_add_permission(self, request):
        """Whoever invites decides about roles in the portal too: the owner about all, the IT manager about staff."""
        return bool(request.user.company_id) and request.user.manages and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return False

    def get_form(self, request, obj=None, **kwargs):
        return type("Invite", (super().get_form(request, obj, **kwargs),), {"request": request})

    @display(description="State", label={"joined": "success", "old": "danger", "sent": "info", "link": "warning"})
    def state(self, i):
        if i.accepted_at:
            return "joined", "Joined"
        if i.expires_at < timezone.now():
            return "old", "Too old"
        return ("sent", "Email sent") if i.delivered else ("link", "Email not sent")

    def _post(self, request, invitation):
        if link := post_invitation(invitation, request):
            messages.warning(request, f"Email is not set up, so pass this link on to {invitation.name} yourself. It works for 72 hours: {link}")
        else:
            messages.success(request, f"The invitation for {invitation.name} is on its way to {invitation.email}.")

    def save_model(self, request, obj, form, change):
        obj.company, obj.invited_by = request.user.company, request.user
        self._post(request, obj)

    @admin.action(description="Send again, with a new link", permissions=["add"])
    def send_again(self, request, rows):
        for invitation in rows.filter(accepted_at=None, company=request.user.company):
            if request.user.may_manage(invitation.role):
                self._post(request, invitation)


@admin.register(Call)
class CallAdmin(ReadOnly, ModelAdmin):
    """Call log: participants and times only. Media is never stored."""

    list_display = ["created_at", "caller", "kind", "answered_by", "result", "length"]
    list_filter = ["state", "video", ("created_at", RangeDateTimeFilter)]
    list_filter_submit = True
    list_select_related = ["caller", "answered_by"]
    fields = ["created_at", "caller", "answered_by", "video", "state", "answered_at", "ended_at"]

    @display(description="Kind")
    def kind(self, call):
        return "Video" if call.video else "Voice"

    @display(description="Result", label={"missed": "danger", "declined": "warning", "ended": "success", "active": "info"})
    def result(self, call):
        return call.state, call.get_state_display()

    @display(description="Length")
    def length(self, call):
        return str(call.ended_at - call.answered_at).split(".")[0] if call.ended_at and call.answered_at else ""


@admin.register(LogEntry)
class LogEntryAdmin(ReadOnly, ModelAdmin):
    """Audit log of changes made in the admin."""

    list_display = ["action_time", "user", "what", "content_type", "object_repr", "change"]
    list_filter = ["action_flag", ("action_time", RangeDateTimeFilter)]
    list_filter_submit = True
    list_select_related = ["user", "content_type"]
    search_fields = ["object_repr", "user__name"]

    def get_queryset(self, request):
        return super().get_queryset(request)

    @display(description="What", label={1: "success", 2: "info", 3: "danger"})
    def what(self, entry):
        return entry.action_flag, entry.get_action_flag_display()

    @display(description="Change")
    def change(self, entry):
        return entry.get_change_message()
