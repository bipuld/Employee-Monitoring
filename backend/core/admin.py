"""Admin site for whoever runs the system, over all companies.

Private messages, private tasks and emails are intentionally not shown."""
import base64
import secrets
from datetime import timedelta

from django import forms
from django.contrib import admin, messages
from django.contrib.admin.models import LogEntry
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.contrib.auth.forms import UsernameField
from django.contrib.auth.models import Group
from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.urls import reverse
from django.utils import timezone
from django.utils.html import format_html, format_html_join
from rest_framework.exceptions import ValidationError as ApiError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from unfold.admin import ModelAdmin, TabularInline
from unfold.contrib.filters.admin import RangeDateTimeFilter
from unfold.decorators import action, display
from unfold.forms import AdminPasswordChangeForm, UserChangeForm, UserCreationForm
from unfold.widgets import UnfoldAdminEmailInputWidget, UnfoldAdminFileFieldWidget, UnfoldAdminSelectWidget, UnfoldAdminTextInputWidget, UnfoldBooleanWidget

from . import departments, mail
from .invites import InvitationSerializer, post_invitation, waiting
from .models import Call, Company, CompanyLogo, Department, Invitation, User
from .panel import ReadOnly, acting_for, as_csv, companies, first_company, may_manage
from .serializers import CompanySerializer, picture
from .views import company_changed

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


class WholeDelete:
    """Superusers can delete one record with everything that belongs to it. The next page lists it all first."""

    def get_deleted_objects(self, objs, request):
        found, counts, missing, protected = super().get_deleted_objects(objs, request)
        return found, counts, set() if request.user.is_superuser else missing, protected

    def get_actions(self, request):
        actions = super().get_actions(request)
        actions.pop("delete_selected", None)  # one at a time
        return actions


class CompanyForm(forms.ModelForm):
    new_logo = forms.FileField(label="Logo", required=False, widget=UnfoldAdminFileFieldWidget, help_text="PNG, JPEG or WebP, at most 1 MB. Empty: the logo stays as it is.")
    no_logo = forms.BooleanField(label="Remove the logo", required=False, widget=UnfoldBooleanWidget)

    def clean_new_logo(self):
        file = self.cleaned_data.get("new_logo")
        if not file:
            return None
        if file.size > 1024 * 1024:
            raise forms.ValidationError("At most 1 MB.")
        try:
            return picture(base64.b64encode(file.read()).decode())
        except ApiError as e:
            raise forms.ValidationError([str(p) for p in e.detail["logo"]]) from e

    class Meta:
        model, fields = Company, ["name", "phone", "country", "time_zone", "email_domain", "about", "accent", "website", "email", "address", "city", "latitude", "longitude", "assistant"]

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


class PeopleInline(ReadOnly, TabularInline):
    model, extra, tab, show_change_link = User, 0, True, True
    fields = readonly_fields = ["name", "username", "email", "job", "is_active", "last_seen"]
    verbose_name_plural = "people"

    @display(description="Role")
    def job(self, user):
        return user.get_role_display()


class DepartmentsInline(ReadOnly, TabularInline):
    model, extra, tab, show_change_link = Department, 0, True, True
    fields = readonly_fields = ["name", "about"]


@admin.register(Company)
class CompanyAdmin(WholeDelete, ModelAdmin):
    form, inlines = CompanyForm, [DepartmentsInline, PeopleInline]
    list_display = ["name", "owners", "staff", "phone", "country", "email_domain", "created_at"]
    list_filter = ["country", ("created_at", RangeDateTimeFilter)]
    list_filter_submit = True
    search_fields = ["name", "phone", "email", "email_domain", "users__name", "users__email"]
    readonly_fields = ["manage", "created_at"]
    fieldsets = [
        ("Manage", {"fields": ["manage"]}),
        (None, {"fields": [("name", "phone"), ("about", "accent"), ("website", "email"), "address", ("country", "time_zone"), ("new_logo", "no_logo")]}),
        ("Office place", {"fields": ["city", ("latitude", "longitude")], "description": "For the weather and the calendar."}),
        ("Assistant", {"fields": ["assistant"]}),
        ("Company email", {"fields": ["email_domain"], "description": "Shown as the example when staff connect their mailbox. Any address works."}),
    ]

    def get_queryset(self, request):
        rows = super().get_queryset(request).prefetch_related(Prefetch("users", User.objects.filter(role=User.Role.OWNER, is_active=True), "active_owners"))
        return rows.annotate(staff_all=Count("users", filter=Q(users__is_active=True), distinct=True))

    def get_fieldsets(self, request, obj=None):
        return self.fieldsets if obj else self.fieldsets[1:]

    def get_inlines(self, request, obj):
        return self.inlines if obj else []

    def has_delete_permission(self, request, obj=None):
        """Not the company of the administrator, whose account would go with it."""
        return request.user.is_superuser and not (obj and obj.pk == request.user.company_id)

    @display(description="Owner")
    def owners(self, company):
        return ", ".join(u.name for u in company.active_owners) or "No owner yet"

    @display(description="Go to")
    def manage(self, company):
        """Links to everything of this company."""
        links = [
            ("People", "core_user_changelist", "company__id__exact"), ("Tasks", "work_task_changelist", "company__id__exact"),
            ("Invitations", "core_invitation_changelist", "company__id__exact"), ("Events", "days_entry_changelist", "company__id__exact"),
            ("Activity", "work_event_changelist", "task__company__id__exact"), ("Calls", "core_call_changelist", "caller__company__id__exact"),
            ("Invite someone", "core_invitation_add", "company"), ("Send a task", "work_task_add", "company"), ("Add an event", "days_entry_add", "company"),
        ]
        return format_html_join(" \u00b7 ", '<a class="text-primary-600 dark:text-primary-500" href="{}?{}={}">{}</a>', ((reverse(f"admin:{page}"), key, company.pk, label) for label, page, key in links))

    @display(description="Staff", ordering="staff_all")
    def staff(self, company):
        return company.staff_all

    def save_model(self, request, obj, form, change):
        logo = form.cleaned_data.get("new_logo")
        with transaction.atomic():
            if logo:
                obj.logo = secrets.token_hex(16)
            elif form.cleaned_data.get("no_logo"):
                obj.logo = ""
            super().save_model(request, obj, form, change)
            if logo:
                CompanyLogo.objects.update_or_create(company=obj, defaults={"content_type": logo[0], "data": logo[1]})
            elif not obj.logo:
                CompanyLogo.objects.filter(company=obj).delete()
        if change:
            company_changed(obj)
        else:
            messages.info(request, format_html('This company has no owner yet. <a href="{}?company={}&role=owner">Invite the owner</a>', reverse("admin:core_invitation_add"), obj.pk))


class DepartmentForm(forms.ModelForm):
    class Meta:
        model, fields = Department, ["company", "name", "about"]

    def clean(self):
        data = super().clean()
        company = self.instance.company if self.instance.pk else data.get("company")
        if self.errors or not company:
            return data
        check = departments.DepartmentSerializer(self.instance if self.instance.pk else None, data={"name": data["name"], "about": data.get("about", "")}, context={"company": company})
        if not check.is_valid():
            for field, problems in check.errors.items():
                self.add_error(field, [str(p) for p in problems])
        elif not self.instance.pk and company.departments.count() >= departments.MOST:
            self.add_error(None, f"At most {departments.MOST} departments.")
        return data


@admin.register(Department)
class DepartmentAdmin(ModelAdmin):
    """Departments of every company. The owner has the same list in the portal."""

    form = DepartmentForm
    list_display, list_select_related = ["name", "company", "about", "people"], ["company"]
    list_filter, search_fields = ["company"], ["name", "company__name"]
    ordering = ["company__name", "position", "id"]

    def get_actions(self, request):
        return {}

    def get_readonly_fields(self, request, obj=None):
        return ["company"] if obj else []

    def get_changeform_initial_data(self, request):
        company = first_company(request)
        return {"company": company and company.pk, **super().get_changeform_initial_data(request)}

    def has_change_permission(self, request, obj=None):
        return super().has_change_permission(request, obj) and not (obj and obj.fixed)

    def has_delete_permission(self, request, obj=None):
        """Only an empty one. The portal can move its people and tasks to another department first."""
        from work.models import Task

        if not super().has_delete_permission(request, obj) or not obj:
            return False
        used = User.objects.filter(company=obj.company_id, role=obj.key).exists() or Task.objects.filter(company=obj.company_id, desk=obj.key).exists() or waiting(obj.company).filter(role=obj.key).exists()
        last = not obj.company.departments.exclude(pk=obj.pk).exclude(key=User.Role.IT_MANAGER).exists()
        return not (used or last or obj.fixed)

    @display(description="People")
    def people(self, row):
        return User.objects.filter(company=row.company_id, role=row.key, is_active=True).count()

    def save_model(self, request, obj, form, change):
        if change:
            super().save_model(request, obj, form, change)
            departments.tell(obj.company)
            return
        made = departments.add(obj.company, {"name": obj.name, "about": obj.about})
        obj.pk, obj.key, obj.position, obj._state.adding = made.pk, made.key, made.position, False

    def delete_model(self, request, obj):
        company = obj.company
        super().delete_model(request, obj)
        departments.tell(company)


class DepartmentFilter(admin.SimpleListFilter):
    title, parameter_name, owner = "department", "desk", False

    def lookups(self, request, model_admin):
        return departments.choices(owner=self.owner)

    def queryset(self, request, rows):
        return rows.filter(**{self.parameter_name: self.value()}) if self.value() else rows


class RoleFilter(DepartmentFilter):
    title, parameter_name, owner = "role", "role", True


class RoleChoice:
    """Role as a list with the departments of the company, on forms that have both."""

    def offer_roles(self, company=None):
        if "role" in self.fields:
            initial = self.fields["role"].initial
            self.fields["role"] = forms.ChoiceField(choices=departments.choices(company, owner=True), initial=initial, widget=UnfoldAdminSelectWidget, help_text="The owner, or a department of the company.")

    def check_role(self, data):
        company = data.get("company")
        if company and data.get("role") and not departments.known(company.pk, data["role"], owner=True):
            self.add_error("role", f"{company.name} has no such department.")


class OptionalUsername(UsernameField):
    """Staff have no username. Django's own field cannot be empty."""

    def to_python(self, value):
        return super().to_python(value) if value else None


class StaffAddForm(RoleChoice, UserCreationForm):
    class Meta(UserCreationForm.Meta):
        model, field_classes = User, {"username": OptionalUsername}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.offer_roles()

    def clean(self):
        data = super().clean()
        self.check_role(self.cleaned_data)
        return data


class StaffForm(RoleChoice, UserChangeForm):
    class Meta(UserChangeForm.Meta):
        model, field_classes = User, {"username": OptionalUsername}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # All of them if the company changes in the same step.
        moved = self.is_bound and str(self.data.get("company", "")) != str(self.instance.company_id or "")
        self.offer_roles(None if moved else self.instance.company)

    def clean(self):
        data = super().clean()
        self.check_role(data)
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
class UserAdmin(WholeDelete, BaseUserAdmin, ModelAdmin):
    form, add_form, change_password_form = StaffForm, StaffAddForm, AdminPasswordChangeForm
    list_display = ["person", "company", "signs_in_with", "job", "open_tasks", "late_tasks", "done_week", "account", "last_seen"]
    list_filter = ["company", RoleFilter, "is_active", OnlineFilter, "is_staff"]
    list_filter_submit = True
    search_fields = ["name", "username", "phone", "email", "company__name"]
    ordering = ["name"]
    readonly_fields = ["last_login", "date_joined", "last_seen"]
    actions = ["open_accounts", "close_accounts", "sign_out", "test_email", "export"]
    fieldsets = [
        (None, {"fields": [("name", "phone"), ("username", "email"), "email_verified", "password"], "description": "Owners and administrators sign in with the username or the email, everyone else with the email."}),
        ("Work", {"fields": [("role", "company"), ("about", "language")]}),
        ("Access", {"fields": ["is_active", "is_staff", "is_superuser"], "description": "Active: may sign in. Staff status and superuser status together: runs the whole system from this control panel, over all companies. Leave the company empty for such an account."}),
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
        company = first_company(request)
        return {"company": company and company.pk, **super().get_changeform_initial_data(request)}

    def has_delete_permission(self, request, obj=None):
        """Closing an account keeps the history, so that is the usual way. Superusers can delete one for good."""
        return request.user.is_superuser and not (obj and (obj == request.user or ends_ownership(obj, obj.role, False)))

    def delete_model(self, request, obj):
        with transaction.atomic():
            if obj.is_active:
                obj.is_active = False
                obj.save(update_fields=["is_active"])  # releases their group tasks and mailbox
            super().delete_model(request, obj)

    @display(description="Name", header=True, ordering="name")
    def person(self, user):
        return user.name, user.email or "No email", "".join(w[0] for w in user.name.split()[:2]).upper()

    @display(description="Role", ordering="role", label={"system": "danger", "owner": "warning", "it_manager": "info"})
    def job(self, user):
        return ("system", "System admin") if user.is_superuser and not user.company_id else (user.role, user.get_role_display())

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


class InviteForm(RoleChoice, forms.ModelForm):
    request = None

    class Meta:
        model, fields = Invitation, ["company", "name", "email", "phone", "role", "language"]
        widgets = {"company": UnfoldAdminSelectWidget, "name": UnfoldAdminTextInputWidget, "email": UnfoldAdminEmailInputWidget, "phone": UnfoldAdminTextInputWidget, "language": UnfoldAdminSelectWidget}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["company"].queryset = companies(self.request).order_by("name")
        self.offer_roles()

    def clean(self):
        data = super().clean()
        if self.errors:
            return data
        company = data["company"]
        check = InvitationSerializer(data={k: v for k, v in data.items() if k != "company"}, context={"request": acting_for(self.request, company)})
        try:
            check.is_valid(raise_exception=True)
        except ApiError as e:
            for field, problems in e.detail.items():
                self.add_error(field if field in self.fields else None, [str(p) for p in problems])
            return data
        if waiting(company).filter(email=check.validated_data["email"]).exists():
            self.add_error("email", "This person is invited already. Send it again from the list.")
        return {**data, **check.validated_data}


@admin.register(Invitation)
class InvitationAdmin(ModelAdmin):
    form = InviteForm
    list_display = ["name", "company", "email", "job", "sent_at", "state"]
    list_select_related = ["company"]
    list_filter = ["company", RoleFilter, ("sent_at", RangeDateTimeFilter)]
    list_filter_submit = True
    search_fields = ["name", "email", "company__name"]
    actions = ["send_again"]

    @display(description="Role", ordering="role")
    def job(self, invitation):
        return invitation.get_role_display()

    def has_add_permission(self, request):
        """Superusers invite for every company. Others as in the portal: the owner all roles, the IT manager staff."""
        return may_manage(request, request.user.company_id) and super().has_add_permission(request)

    def get_changeform_initial_data(self, request):
        company = first_company(request)
        return {**super().get_changeform_initial_data(request), "company": company and company.pk}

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
        if link := post_invitation(invitation, acting_for(request, invitation.company)):
            messages.warning(request, f"Email is not set up, so pass this link on to {invitation.name} yourself. It works for 72 hours: {link}")
        else:
            messages.success(request, f"The invitation for {invitation.name} is on its way to {invitation.email}.")

    def save_model(self, request, obj, form, change):
        obj.invited_by = request.user
        self._post(request, obj)

    @admin.action(description="Send again, with a new link", permissions=["add"])
    def send_again(self, request, rows):
        for invitation in rows.filter(accepted_at=None, company__in=companies(request)).select_related("company"):
            if acting_for(request, invitation.company).user.may_manage(invitation.role):
                self._post(request, invitation)


@admin.register(Call)
class CallAdmin(ReadOnly, ModelAdmin):
    """Call log: participants and times only. Media is never stored."""

    list_display = ["created_at", "caller", "company", "kind", "answered_by", "result", "length"]
    list_filter = ["caller__company", "state", "video", ("created_at", RangeDateTimeFilter)]
    list_filter_submit = True
    list_select_related = ["caller__company", "answered_by"]
    fields = ["created_at", "caller", "answered_by", "video", "state", "answered_at", "ended_at"]

    @display(description="Company", ordering="caller__company__name")
    def company(self, call):
        return call.caller.company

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
