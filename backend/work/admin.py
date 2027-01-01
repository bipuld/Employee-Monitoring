"""Task admin. Changes go through services.py, so notifications are sent as usual."""
from django import forms
from django.contrib import admin, messages
from django.db import transaction
from django.utils import timezone
from unfold.admin import ModelAdmin, TabularInline
from unfold.contrib.filters.admin import RangeDateTimeFilter
from unfold.decorators import display
from unfold.widgets import UnfoldAdminRadioSelectWidget, UnfoldAdminSelectMultipleWidget, UnfoldAdminSelectWidget, UnfoldAdminTextareaWidget

from core import departments
from core.admin import DepartmentFilter
from core.models import Company, User
from core.panel import PersonChoices, ReadOnly, acting_for, as_csv, companies, first_company, may_manage

from . import services
from .models import Comment, Event, Step, Task, TaskFile
from .serializers import NewTaskSerializer, TaskSerializer

S = Task.Status


class TaskForm(forms.ModelForm):
    request = None
    company = forms.ModelChoiceField(Company.objects.none(), widget=UnfoldAdminSelectWidget)
    send_to = forms.ChoiceField(label="Who does it", choices=[("everyone", "All staff"), ("people", "One person or a group"), ("desk", "A department")], widget=UnfoldAdminRadioSelectWidget, initial="everyone")
    people = PersonChoices(User.objects.none(), required=False, widget=UnfoldAdminSelectMultipleWidget(attrs={"size": 9}), help_text="Hold Ctrl to choose several. With two or more, each has a part of their own.")
    desk = forms.ChoiceField(required=False, widget=UnfoldAdminSelectWidget, help_text="Everyone in the department sees it. The first one to take it does it.")
    checklist = forms.CharField(label="Steps", required=False, widget=UnfoldAdminTextareaWidget(attrs={"rows": 4}), help_text="One on each line.")

    class Meta:
        model, fields = Task, ["title", "notes", "priority", "due_at", "alarm_before", "repeat", "approval"]
        help_texts = {"alarm_before": "Minutes before the due time that the phone rings. 0: at the time. Empty: no alarm.", "repeat": "Needs a due time.", "approval": "\"Done\" waits until the maker or a manager accepts the work."}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        task = self.instance
        allowed = companies(self.request).order_by("name")
        if task.pk:
            allowed = allowed.filter(pk=task.company_id)
            self.fields.pop("company", None)
        else:
            self.fields["company"].queryset = allowed
            chosen = self.data.get("company", "") if self.is_bound else self.initial.get("company")
            if str(chosen or "").isdigit():
                allowed = allowed.filter(pk=chosen)
        only = task.company if task.pk else allowed.first() if len(allowed[:2]) == 1 else None
        self.fields["desk"].choices = [("", "Choose a department"), *departments.choices(only)]
        self.fields["people"].queryset = User.objects.filter(company__in=allowed, is_active=True).select_related("company").order_by("company__name", "name")
        if task.pk:
            del self.fields["checklist"]
            self.initial["send_to"] = "everyone" if task.everyone else "desk" if task.desk else "people"
            self.initial["desk"] = task.desk
            self.initial["people"] = list(services.inside(task).values_list("assignee", flat=True)) if task.group else [task.assignee_id]

    def clean(self):
        data, task = super().clean(), self.instance
        if self.errors:
            return data
        body = {k: data[k] for k in self.Meta.fields if k in data}
        body["due_at"] = data["due_at"].isoformat() if data.get("due_at") else None
        to, people = data["send_to"], [p.pk for p in data.get("people") or []]
        if to == "people" and not people:
            self.add_error("people", "Choose at least one person.")
        elif to == "desk" and not data.get("desk"):
            self.add_error("desk", "Choose a department.")
        elif to == "everyone":
            body["everyone"] = True
        elif to == "desk":
            body["desk"] = data["desk"]
            if task.pk and task.desk != data["desk"]:
                body["assignee"] = None  # someone who took it keeps it while the department stays the same
        elif len(people) > 1 or task.group:
            body["people"] = people
        else:
            body.update(assignee=people[0], desk="")
        if self.errors:
            return data
        if not task.pk:
            body["steps"] = [line.strip()[:200] for line in data.get("checklist", "").splitlines() if line.strip()][:50]
        self.acting = acting_for(self.request, task.company if task.pk else data["company"])
        shape = TaskSerializer if task.pk else NewTaskSerializer
        check = shape(task if task.pk else None, data=body, partial=bool(task.pk), context={"request": self.acting})
        if check.is_valid():
            self.checked = check.validated_data
        else:
            for field, problems in check.errors.items():
                self.add_error(field if field in self.fields else "people" if field == "assignee" else None, [str(p) for p in problems])
        if to == "everyone" and not task.pk and not services.all_staff(data["company"], self.request.user):
            self.add_error("send_to", "This company has no other staff yet.")
        return data


class Below(ReadOnly, TabularInline):
    extra, tab, fk_name = 0, True, "task"


class StepInline(Below):
    model, fields = Step, ["text", "done"]


class CommentInline(Below):
    model, fields, readonly_fields = Comment, ["created_at", "author", "text"], ["created_at"]


class FileInline(Below):
    model, verbose_name_plural = TaskFile, "files"
    fields = readonly_fields = ["name", "kilobytes", "by", "created_at"]

    def get_queryset(self, request):
        return super().get_queryset(request).defer("data")

    @display(description="Size")
    def kilobytes(self, file):
        return f"{max(1, file.size // 1000)} KB"


class EventInline(Below):
    model, fields, readonly_fields, verbose_name_plural = Event, ["at", "actor", "told"], ["at", "told"], "history"


class PartInline(Below):
    model, fk_name, verbose_name_plural = Task, "part_of", "people"
    fields = readonly_fields = ["who", "progress", "seen_at", "started_at", "done_at"]

    @display(description="Person")
    def who(self, part):
        return part.assignee.name if part.assignee else "Someone who left"

    @display(description="State")
    def progress(self, part):
        return "Taken off" if part.removed else part.get_status_display()


class LateFilter(admin.SimpleListFilter):
    title, parameter_name = "time", "time"

    def lookups(self, request, model_admin):
        return [("late", "Late"), ("today", "Due today"), ("none", "Without a date")]

    def queryset(self, request, rows):
        match self.value():
            case "late":
                return rows.filter(status__in=Task.OPEN, due_at__lt=timezone.now())
            case "today":
                return rows.filter(due_at__date=timezone.localdate())
            case "none":
                return rows.filter(due_at=None)


@admin.register(Task)
class TaskAdmin(ModelAdmin):
    form = TaskForm
    list_display = ["title", "company", "state", "urgency", "who", "due", "maker"]
    list_filter = ["company", "status", "priority", DepartmentFilter, LateFilter, "group", ("due_at", RangeDateTimeFilter), ("assignee", admin.RelatedOnlyFieldListFilter)]
    list_filter_submit = True
    list_select_related = ["company", "assignee", "created_by"]
    search_fields = ["title", "notes", "company__name"]
    date_hierarchy = "due_at"
    list_per_page = 50
    actions = ["finish", "cancel", "bring_back", "export"]
    fieldsets = [
        (None, {"fields": ["company", "title", "notes"]}),
        ("Who does it", {"fields": ["send_to", "people", "desk", "approval"]}),
        ("When", {"fields": [("due_at", "alarm_before"), ("repeat", "priority")]}),
    ]

    # --- What can be seen and done ---

    def get_queryset(self, request):
        """Exclude private tasks and the parts of group tasks."""
        return super().get_queryset(request).filter(private=False, part_of=None)

    def has_add_permission(self, request):
        return may_manage(request, request.user.company_id) and super().has_add_permission(request)

    def has_change_permission(self, request, obj=None):
        return may_manage(request, obj.company_id if obj else request.user.company_id) and super().has_change_permission(request, obj)

    def get_readonly_fields(self, request, obj=None):
        return ["company"] if obj else []

    def get_changeform_initial_data(self, request):
        company = first_company(request)
        return {**super().get_changeform_initial_data(request), "company": company and company.pk}

    def view_on_site(self, task):
        return f"/?task={task.pk}"

    def get_fieldsets(self, request, obj=None):
        sets = list(self.fieldsets)
        return sets if obj else [*sets, ("Steps", {"fields": ["checklist"]})]

    def get_form(self, request, obj=None, change=False, **kwargs):
        if obj and not self.has_change_permission(request, obj):
            return super().get_form(request, obj, change, **{**kwargs, "form": forms.ModelForm, "fields": []})
        kwargs["fields"] = TaskForm.Meta.fields
        return type("TaskFormHere", (super().get_form(request, obj, change, **kwargs),), {"request": request})

    def get_inlines(self, request, obj):
        return ([PartInline] if obj.group else []) + [StepInline, FileInline, CommentInline, EventInline] if obj else []

    # --- The list ---

    @display(description="State", ordering="status", label={"todo": "info", "doing": "warning", "blocked": "danger", "review": "warning", "done": "success"})
    def state(self, task):
        return task.status, task.get_status_display()

    @display(description="Priority", ordering="priority", label={3: "danger", 2: "warning"})
    def urgency(self, task):
        return task.priority, task.get_priority_display()

    @display(description="Does it")
    def who(self, task):
        if task.group:
            states = list(task.parts.filter(removed=False).values_list("status", flat=True))
            return f"{'All staff' if task.everyone else 'Group'}: {states.count(S.DONE)} of {len(states)} finished"
        return task.assignee.name if task.assignee else f"{task.get_desk_display()} (nobody yet)"

    @display(description="Due", ordering="due_at")
    def due(self, task):
        if not task.due_at:
            return "No date"
        late = "Late, " if task.status in Task.OPEN and task.due_at < timezone.now() else ""
        return late + timezone.localtime(task.due_at).strftime("%d %b %Y, %H:%M")

    @display(description="Made by", ordering="created_by__name")
    def maker(self, task):
        return task.created_by.name if task.created_by else "Someone who left"

    # --- Changes ---

    def _locked(self, pk):
        return Task.objects.select_for_update(of=("self",)).select_related("company", "assignee", "created_by").get(pk=pk)

    def save_model(self, request, obj, form, change):
        with transaction.atomic():
            if change:
                if form.has_changed():
                    services.edit(self._locked(obj.pk), form.checked, request.user)
            else:
                obj.pk = services.create(form.acting.user, form.checked).pk
        obj.refresh_from_db()
        obj._state.adding = False

    def delete_model(self, request, obj):
        with transaction.atomic():
            services.delete(self._locked(obj.pk), request.user)

    def delete_queryset(self, request, rows):
        for pk in list(rows.values_list("pk", flat=True)):
            self.delete_model(request, Task(pk=pk))

    def _each(self, request, rows, fits, change, word):
        done, me = 0, request.user
        pks = list(rows.filter(company__in=companies(request)).values_list("pk", flat=True))
        with transaction.atomic():
            for pk in pks:
                task = self._locked(pk)
                if fits(task):
                    change(task, me)
                    self.log_change(request, task, f"{word}.".capitalize())
                    done += 1
        left = rows.count() - done
        messages.success(request, f"{done} {word}.")
        if left:
            messages.info(request, f"{left} left as before. A group task is done only when everyone has finished their part.")

    @admin.action(description="Mark as done", permissions=["change"])
    def finish(self, request, rows):
        self._each(request, rows, lambda t: not t.group and t.status in Task.UNSETTLED, lambda t, me: services.change_status(t, S.DONE, me, final=True), "finished")

    @admin.action(description="Cancel the tasks", permissions=["change"])
    def cancel(self, request, rows):
        self._each(request, rows, lambda t: t.status in Task.UNSETTLED, lambda t, me: services.cancel_group(t, me) if t.group else services.change_status(t, S.CANCELLED, me), "cancelled")

    @admin.action(description="Bring back", permissions=["change"])
    def bring_back(self, request, rows):
        self._each(
            request, rows, lambda t: t.status == S.CANCELLED or (t.status == S.DONE and not t.group),
            lambda t, me: services.reopen_group(t, me) if t.group else services.change_status(t, S.TODO, me), "brought back",
        )

    @admin.action(description="Save as a table (CSV)", permissions=["view"])
    def export(self, request, rows):
        return as_csv("tasks", ["Company", "Task", "State", "Priority", "Does it", "Due", "Made by", "Notes"], (
            [t.company.name, t.title, t.get_status_display(), t.get_priority_display(), self.who(t), self.due(t), self.maker(t), t.notes] for t in rows.select_related("company", "assignee", "created_by")
        ))


@admin.register(Event)
class EventAdmin(ReadOnly, ModelAdmin):
    """History of all non-private tasks."""

    list_display = ["at", "company", "actor", "told", "task"]
    list_filter = ["task__company", ("at", RangeDateTimeFilter), ("actor", admin.RelatedOnlyFieldListFilter), "what"]
    list_filter_submit = True
    list_select_related = ["actor", "task__company"]
    search_fields = ["task__title", "actor__name"]
    ordering = ["-id"]
    fields = ["at", "company", "actor", "told", "task"]
    readonly_fields = fields

    @display(description="Company", ordering="task__company__name")
    def company(self, event):
        return event.task.company

    def get_queryset(self, request):
        return super().get_queryset(request).filter(task__private=False)
