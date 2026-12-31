from rest_framework import serializers

from core.models import User

from .models import Comment, Event, Step, Task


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
    parts_all = serializers.IntegerField(read_only=True, default=0)
    parts_done = serializers.IntegerField(read_only=True, default=0)
    may_edit = serializers.SerializerMethodField()
    # For a group task: the people, or all staff.
    people = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), many=True, required=False, write_only=True)
    everyone = serializers.BooleanField(required=False)

    class Meta:
        model = Task
        validators = []  # who has a part of a group is decided in services.py, never by the form
        fields = [
            "id", "title", "notes", "status", "priority", "due_at", "repeat", "alarm_before", "alarm_at", "alarm", "private", "desk", "desk_name",
            "assignee", "assignee_name", "created_by", "created_by_name", "created_at", "done_at", "steps_all", "steps_done", "comments_all", "may_edit",
            "group", "everyone", "people", "part_of", "removed", "parts_all", "parts_done", "seen_at", "started_at",
        ]
        read_only_fields = ["status", "alarm_at", "alarm", "created_by", "created_at", "done_at", "group", "part_of", "removed", "seen_at", "started_at"]

    def get_may_edit(self, task) -> bool:
        me = self.context["request"].user
        return not task.part_of_id and (me.manages or task.created_by_id == me.pk)

    def validate_title(self, title):
        return " ".join(title.split())

    def validate_assignee(self, person):
        if person and (person.company_id != self.context["request"].user.company_id or not person.is_active):
            raise serializers.ValidationError("Choose someone from your team.")
        return person

    def validate_people(self, people):
        return [self.validate_assignee(p) for p in {p.pk: p for p in people}.values()]

    def validate(self, data):
        me, task = self.context["request"].user, self.instance
        if data.get("people") or data.get("everyone"):
            if not me.manages:
                raise serializers.ValidationError({"people": ["Only the owner and the IT manager give a task to a group."]})
            if task and not task.group:
                raise serializers.ValidationError({"people": ["Make a new task for a group."]})
            if data.get("assignee") or data.get("desk") or data.get("private"):
                raise serializers.ValidationError({"people": ["A group task has no desk and no single person, and is not private."]})
        elif task and task.group:
            if data.get("assignee") or data.get("desk") or data.get("private"):
                raise serializers.ValidationError({"people": ["This is a group task. Change its people instead."]})
            if "people" in data:
                raise serializers.ValidationError({"people": ["Choose at least one person."]})

        def now(field, default=None):
            return data[field] if field in data else getattr(self.instance, field, default)

        if now("private", False):
            if now("desk") or (now("assignee") and now("assignee") != (self.instance.created_by if self.instance else self.context["request"].user)):
                raise serializers.ValidationError({"private": ["A private task is only for yourself."]})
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


class PartSerializer(serializers.ModelSerializer):
    """How far one person of a group is."""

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
    events = EventSerializer(many=True, read_only=True)
    parts = PartSerializer(many=True, read_only=True)

    class Meta(TaskSerializer.Meta):
        fields = [*TaskSerializer.Meta.fields, "steps", "comments", "events", "parts"]
