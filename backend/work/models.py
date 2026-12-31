"""Tasks: for oneself, for a colleague, or for a desk such as IT."""
from django.core.validators import MaxValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from core.models import DESKS, Company, User


class TaskQuerySet(models.QuerySet):
    def seen_by(self, user):
        """Managers see all but private tasks. Others see what they made, what is theirs, and their desk's."""
        rows = self.filter(company=user.company_id)
        if user.manages:
            return rows.filter(Q(private=False) | Q(created_by=user))
        return rows.filter(Q(created_by=user) | Q(assignee=user) | Q(desk=user.role))

    def open(self):
        return self.filter(status__in=Task.OPEN)


class Task(models.Model):
    class Status(models.TextChoices):
        TODO = "todo", "To do"
        DOING = "doing", "In progress"
        BLOCKED = "blocked", "Blocked"
        DONE = "done", "Done"
        CANCELLED = "cancelled", "Cancelled"

    class Priority(models.IntegerChoices):
        LOW = 0
        NORMAL = 1
        HIGH = 2
        URGENT = 3

    class Repeat(models.TextChoices):
        NONE = "none"
        DAILY = "daily"
        WEEKDAYS = "weekdays"
        WEEKLY = "weekly"
        MONTHLY = "monthly"

    class Alarm(models.TextChoices):
        OFF = "off"  # none, or already answered
        SET = "set"
        RINGING = "ringing"

    OPEN = (Status.TODO, Status.DOING, Status.BLOCKED)

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="tasks")
    title = models.CharField(max_length=200)
    notes = models.TextField(blank=True, max_length=4000)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="tasks_made")
    assignee = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="tasks")
    # Sent to everyone with this role. Whoever takes it becomes the assignee, and the desk still sees it.
    desk = models.CharField(max_length=12, blank=True, choices=[(d.value, d.label) for d in DESKS])
    private = models.BooleanField(default=False)  # only for its maker, also hidden from managers
    status = models.CharField(max_length=9, choices=Status, default=Status.TODO)
    priority = models.PositiveSmallIntegerField(choices=Priority, default=Priority.NORMAL)
    due_at = models.DateTimeField(null=True, blank=True)
    repeat = models.CharField(max_length=8, choices=Repeat, default=Repeat.NONE)
    # Minutes before the due time that it rings; empty: it does not.
    alarm_before = models.PositiveIntegerField(null=True, blank=True, validators=[MaxValueValidator(7 * 24 * 60)])
    alarm_at = models.DateTimeField(null=True, blank=True, editable=False)
    alarm = models.CharField(max_length=7, choices=Alarm, default=Alarm.OFF, editable=False)
    late_told = models.BooleanField(default=False, editable=False)
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    changed_at = models.DateTimeField(auto_now=True)
    done_at = models.DateTimeField(null=True, blank=True)
    done_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    # The next one of a repeating task. A task that is reopened and done again does not make a second.
    # A group task holds one part for each person. A part is a task of its own, with its own status, alarm and steps,
    # so everyone is tracked alone. The group task is done when every part is.
    group = models.BooleanField(default=False, editable=False)
    everyone = models.BooleanField(default=False, editable=False)  # all staff, also those who join later
    part_of = models.ForeignKey("self", on_delete=models.CASCADE, null=True, blank=True, editable=False, related_name="parts")
    removed = models.BooleanField(default=False, editable=False)  # a part of someone who was taken off
    seen_at = models.DateTimeField(null=True, blank=True, editable=False)  # when the assignee first opened it
    started_at = models.DateTimeField(null=True, blank=True, editable=False)
    follows = models.OneToOneField("self", on_delete=models.SET_NULL, null=True, blank=True, editable=False, related_name="next")

    objects = TaskQuerySet.as_manager()

    class Meta:
        ordering = [models.F("due_at").asc(nulls_last=True), "-priority", "id"]
        indexes = [
            models.Index(fields=["company", "status", "due_at"]), models.Index(fields=["assignee", "status"]),
            models.Index(fields=["alarm", "alarm_at"]), models.Index(fields=["company", "done_at"]),
        ]
        constraints = [models.UniqueConstraint(fields=["part_of", "assignee"], name="one_part_each")]

    def __str__(self):
        return self.title

    @property
    def top(self):
        """The group task of a part, else the task itself."""
        return self.part_of if self.part_of_id else self


class Step(models.Model):
    """One line of a checklist."""

    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="steps")
    text = models.CharField(max_length=200)
    done = models.BooleanField(default=False)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.text


class Comment(models.Model):
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    text = models.TextField(max_length=2000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]


class Event(models.Model):
    """History: who did what. Lines are only added."""

    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="events")
    actor = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    what = models.CharField(max_length=20)  # created, assigned, taken, edited, due, or a status
    detail = models.CharField(max_length=200, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    TOLD = {
        "created": "made the task", "assigned": "gave it to", "taken": "took the task", "due": "changed the time", "edited": "edited the task", "todo": "put it back to do", "doing": "started",
        "blocked": "marked it blocked", "done": "finished it", "cancelled": "cancelled it", "seen": "opened it", "removed": "took off", "all_done": "saw that everyone has finished",
    }

    class Meta:
        ordering = ["id"]
        verbose_name_plural = "activity"

    def __str__(self):
        return self.told

    @property
    def told(self):
        if self.what == "created" and self.detail == "repeat":
            return "repeated the task"
        return f"{self.TOLD.get(self.what, self.what)} {self.detail}".strip()
