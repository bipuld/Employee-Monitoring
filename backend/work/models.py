"""Tasks for a user, a group or a desk."""
from django.core.validators import MaxValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from core.departments import label
from core.models import Company, User


class TaskQuerySet(models.QuerySet):
    def seen_by(self, user):
        """Managers see all non-private tasks. Others see their own, assigned and desk tasks."""
        rows = self.filter(company=user.company_id)
        if user.manages:
            return rows.filter(Q(private=False) | Q(created_by=user))
        return rows.filter(Q(created_by=user) | Q(assignee=user) | Q(desk=user.role))

    def open(self):
        return self.filter(status__in=Task.OPEN)

    def to_approve(self, user):
        """Finished work that waits for this user. Mirrors services.may_approve()."""
        rows = self.seen_by(user).filter(status=Task.Status.REVIEW, group=False, removed=False)
        if user.role == User.Role.OWNER:
            return rows
        return rows.filter(Q(created_by=user) | Q(assignee=None) | ~Q(assignee=user) if user.manages else Q(created_by=user))


class Task(models.Model):
    class Status(models.TextChoices):
        TODO = "todo", "To do"
        DOING = "doing", "In progress"
        BLOCKED = "blocked", "Blocked"
        REVIEW = "review", "To approve"  # finished, waits for the one who checks it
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
    UNSETTLED = (*OPEN, Status.REVIEW)  # not accepted yet

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="tasks")
    title = models.CharField(max_length=200)
    notes = models.TextField(blank=True, max_length=4000)
    created_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="tasks_made")
    assignee = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="tasks")
    # Key of the department that receives the task. Whoever takes it becomes the assignee.
    desk = models.CharField(max_length=12, blank=True)
    private = models.BooleanField(default=False)  # only for its maker, also hidden from managers
    status = models.CharField(max_length=9, choices=Status, default=Status.TODO)
    priority = models.PositiveSmallIntegerField(choices=Priority, default=Priority.NORMAL)
    due_at = models.DateTimeField(null=True, blank=True)
    repeat = models.CharField(max_length=8, choices=Repeat, default=Repeat.NONE)
    # Minutes before the due time, or null for no alarm.
    alarm_before = models.PositiveIntegerField(null=True, blank=True, validators=[MaxValueValidator(7 * 24 * 60)])
    alarm_at = models.DateTimeField(null=True, blank=True, editable=False)
    alarm = models.CharField(max_length=7, choices=Alarm, default=Alarm.OFF, editable=False)
    approval = models.BooleanField(default=False)  # "Done" has to be accepted by the maker or a manager
    sent_back = models.CharField(max_length=500, blank=True, editable=False)  # what is missing, until it is finished again
    late_told = models.BooleanField(default=False, editable=False)
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    changed_at = models.DateTimeField(auto_now=True)
    done_at = models.DateTimeField(null=True, blank=True)
    done_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    # Next occurrence of a repeating task, set once so reopening does not create another.
    # A group task has one part per person. Each part is a task with its own status, alarm and steps.
    # The group task is done when all parts are done.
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

    def get_desk_display(self):
        return label(self.company_id, self.desk)

    @property
    def top(self):
        """The parent group task, or the task itself."""
        return self.part_of if self.part_of_id else self


class Step(models.Model):
    """Checklist item."""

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


class TaskFile(models.Model):
    """File on a task, stored in the database. A group shares the files of the group task."""

    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="files")
    by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    name = models.CharField(max_length=150)
    content_type = models.CharField(max_length=60)
    size = models.PositiveIntegerField()
    data = models.BinaryField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.name

    @property
    def photo(self):
        return self.content_type.startswith("image/")


class Event(models.Model):
    """Append-only task history."""

    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="events")
    actor = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    what = models.CharField(max_length=20)  # created, assigned, taken, edited, due, or a status
    detail = models.CharField(max_length=200, blank=True)
    at = models.DateTimeField(auto_now_add=True)

    TOLD = {
        "created": "made the task", "assigned": "gave it to", "taken": "took the task", "passed": "passed it on to", "due": "changed the time", "edited": "edited the task", "todo": "put it back to do", "doing": "started",
        "blocked": "marked it blocked", "done": "finished it", "cancelled": "cancelled it", "seen": "opened it", "removed": "took off", "all_done": "saw that everyone has finished",
        "review": "finished it, to be approved", "accepted": "accepted the work of", "returned": "sent it back to", "file": "added the file", "file_off": "removed the file",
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
