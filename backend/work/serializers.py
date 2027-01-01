from rest_framework import serializers

from core import departments
from core.models import User

from . import services
from .models import Comment, Event, Step, Task, TaskFile


def check_desk(company_id, desk):
    if desk and not departments.known(company_id, desk):
        raise serializers.ValidationError("Choose a department from the list.")
    return desk


class StepSerializer(serializers.ModelSerializer):
    class Meta:
        model = Step
        fields = ["id", "text", "done"]


class CommentSerializer(serializers.ModelSerializer):
    author_name = serializers.CharField(source="author.name", read_only=True, default="")

    class Meta:
        model = Comment
        fields = ["id", "author", "author_name", "text", "created_at"]
        read_only_fields = ["author"]


class FileSerializer(serializers.ModelSerializer):
    by_name = serializers.CharField(source="by.name", read_only=True, default="")

    class Meta:
        model = TaskFile
        fields = ["id", "name", "size", "photo", "by", "by_name", "created_at"]


class EventSerializer(serializers.ModelSerializer):
    actor_name = serializers.CharField(source="actor.name", default="")

    class Meta:
        model = Event
        fields = ["id", "what", "detail", "actor_name", "at"]


class TaskSerializer(serializers.ModelSerializer):
    assignee = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), allow_null=True, required=False)
    assignee_name = serializers.CharField(source="assignee.name", read_only=True, default="")
    created_by_name = serializers.CharField(source="created_by.name", read_only=True, default="")
    desk_name = serializers.CharField(source="get_desk_display", read_only=True)
    steps_all = serializers.IntegerField(read_only=True, default=0)
    steps_done = serializers.IntegerField(read_only=True, default=0)
    comments_all = serializers.IntegerField(read_only=True, default=0)
    files_all = serializers.IntegerField(read_only=True, default=0)
    parts_all = serializers.IntegerField(read_only=True, default=0)
    parts_done = serializers.IntegerField(read_only=True, default=0)
    may_edit = serializers.SerializerMethodField()
    may_work = serializers.SerializerMethodField()
    may_pass = serializers.SerializerMethodField()
    may_approve = serializers.SerializerMethodField()
    # Group task: selected people or all staff.
    people = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), many=True, required=False, write_only=True)
    everyone = serializers.BooleanField(required=False)

    class Meta:
        model = Task
        validators = []  # who has a part of a group is decided in services.py, never by the form
        fields = [
            "id", "title", "notes", "status", "priority", "due_at", "repeat", "alarm_before", "alarm_at", "alarm", "private", "desk", "desk_name",
            "assignee", "assignee_name", "created_by", "created_by_name", "created_at", "done_at", "steps_all", "steps_done", "comments_all", "may_edit", "may_work", "may_pass",
            "group", "everyone", "people", "part_of", "removed", "parts_all", "parts_done", "seen_at", "started_at",
            "approval", "sent_back", "may_approve", "files_all",
        ]
        read_only_fields = ["status", "alarm_at", "alarm", "created_by", "created_at", "done_at", "group", "part_of", "removed", "seen_at", "started_at", "sent_back"]

    def get_may_edit(self, task) -> bool:
        me = self.context["request"].user
        return not task.part_of_id and (me.manages or task.created_by_id == me.pk)

    def get_may_work(self, task) -> bool:
        return services.may_work(task, self.context["request"].user)

    def get_may_pass(self, task) -> bool:
        return services.may_pass(task, self.context["request"].user)

    def get_may_approve(self, task) -> bool:
        return services.may_approve(task, self.context["request"].user)

    def validate_title(self, title):
        return " ".join(title.split())

    def validate_assignee(self, person):
        if person and (person.company_id != self.context["request"].user.company_id or not person.is_active):
            raise serializers.ValidationError("Choose someone from your team.")
        return person

    def validate_desk(self, desk):
        return check_desk(self.context["request"].user.company_id, desk)

    def validate_people(self, people):
        return [self.validate_assignee(p) for p in {p.pk: p for p in people}.values()]

    def validate(self, data):
        me, task = self.context["request"].user, self.instance
        if data.get("people") or data.get("everyone"):
            if not me.manages:
                raise serializers.ValidationError({"people": ["Only the owner and the managers give a task to a group."]})
            if task and not task.group:
                raise serializers.ValidationError({"people": ["Make a new task for a group."]})
            if data.get("assignee") or data.get("desk") or data.get("private"):
                raise serializers.ValidationError({"people": ["A group task has no department and no single person, and is not private."]})
        elif task and task.group:
            if data.get("assignee") or data.get("desk") or data.get("private"):
                raise serializers.ValidationError({"people": ["This is a group task. Change its people instead."]})
            if "people" in data:
                raise serializers.ValidationError({"people": ["Choose at least one person."]})

        if task and task.approval and data.get("approval") is False and not services.may_lift(task, me):
            raise serializers.ValidationError({"approval": ["This work is yours, so someone else has to approve it."]})

        def now(field, default=None):
            return data[field] if field in data else getattr(self.instance, field, default)

        if now("private", False):
            if now("desk") or (now("assignee") and now("assignee") != (self.instance.created_by if self.instance else self.context["request"].user)):
                raise serializers.ValidationError({"private": ["A private task is only for yourself."]})
            if now("approval"):
                raise serializers.ValidationError({"approval": ["A private task is only for yourself, so nobody can approve it."]})
        if not now("due_at"):
            if now("repeat", "none") != "none":
                raise serializers.ValidationError({"due_at": ["A repeating task needs a time."]})
            if now("alarm_before") is not None:
                raise serializers.ValidationError({"due_at": ["An alarm needs a time."]})
        return data


class NewTaskSerializer(TaskSerializer):
    steps = serializers.ListField(child=serializers.CharField(max_length=200), max_length=50, required=False, write_only=True)

    class Meta(TaskSerializer.Meta):
        fields = [*TaskSerializer.Meta.fields, "steps"]


class PassSerializer(serializers.Serializer):
    """Where a task goes next: a department or a person."""

    desk = serializers.CharField(max_length=12, required=False)
    assignee = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), required=False)
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")

    def validate_desk(self, desk):
        return check_desk(self.context["request"].user.company_id, desk)

    def validate(self, data):
        me, task, person = self.context["request"].user, self.context["task"], data.get("assignee")
        if bool(person) == bool(data.get("desk")):
            raise serializers.ValidationError({"desk": ["Choose a department or a person."]})
        if person and (person.company_id != me.company_id or not person.is_active):
            raise serializers.ValidationError({"assignee": ["Choose someone from your team."]})
        if (person and person.pk == task.assignee_id) or (not person and not task.assignee_id and task.desk == data["desk"]):
            raise serializers.ValidationError({"assignee" if person else "desk": ["The task is there already."]})
        return data


class ReviewSerializer(serializers.Serializer):
    """Accept finished work, or send it back and say what is missing."""

    accept = serializers.BooleanField()
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")

    def validate(self, data):
        if not data["accept"] and not data["reason"]:
            raise serializers.ValidationError({"reason": ["Say what is missing."]})
        return data


class PartSerializer(serializers.ModelSerializer):
    """Progress of one group member."""

    person = serializers.IntegerField(source="assignee_id")
    name = serializers.CharField(source="assignee.name", default="")
    role_name = serializers.CharField(source="assignee.get_role_display", default="")
    steps_all = serializers.SerializerMethodField()
    steps_done = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = ["id", "person", "name", "role_name", "status", "removed", "seen_at", "started_at", "done_at", "steps_all", "steps_done"]

    def get_steps_all(self, part) -> int:
        return len(part.steps.all())

    def get_steps_done(self, part) -> int:
        return sum(s.done for s in part.steps.all())


class TaskDetailSerializer(TaskSerializer):
    steps = StepSerializer(many=True, read_only=True)
    comments = CommentSerializer(source="top.comments", many=True, read_only=True)  # a group talks in one place
    files = FileSerializer(source="top.files", many=True, read_only=True)
    events = EventSerializer(many=True, read_only=True)
    parts = PartSerializer(many=True, read_only=True)

    class Meta(TaskSerializer.Meta):
        fields = [*TaskSerializer.Meta.fields, "steps", "comments", "files", "events", "parts"]
