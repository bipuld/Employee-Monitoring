"""Companies, users, conversations, calls and invitations. Tasks are in work/models.py."""
import uuid

from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from .regions import REGIONS


def known_country(code):
    if code not in REGIONS:
        raise ValidationError("Unknown country.")


phone_validator = RegexValidator(r"^\+?\d{7,15}$", "Enter a valid phone number, digits only.")
username_validator = RegexValidator(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$", "3 to 40 letters, digits, dots, dashes or underscores.")


class Company(models.Model):
    """A tenant. Every other record belongs to exactly one company."""

    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=16, blank=True, validators=[phone_validator])
    country = models.CharField(max_length=2, default="NP", validators=[known_country])
    time_zone = models.CharField(max_length=40, blank=True, help_text="Empty: the usual one of the country.")
    # Email domain of the company. Users with an address on it can connect their mailbox.
    email_domain = models.CharField(max_length=120, blank=True)
    mail_provider = models.CharField(max_length=8, default="google", choices=[("google", "Google"), ("zoho", "Zoho"), ("own", "Our web host")])
    # Public profile, visible to staff.
    about = models.CharField(max_length=160, blank=True)
    website = models.CharField(max_length=120, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=160, blank=True)
    logo = models.CharField(max_length=32, blank=True, editable=False, db_index=True)  # the hard-to-guess part of its address
    accent = models.CharField("brand colour", max_length=7, blank=True, validators=[RegexValidator(r"^#[0-9a-fA-F]{6}$", "A colour such as #DB2038.")])
    # City of the office, used for weather and sunrise. Staff locations are never stored.
    city = models.CharField(max_length=60, blank=True)
    latitude = models.FloatField(null=True, blank=True, validators=[MinValueValidator(-90), MaxValueValidator(90)])
    longitude = models.FloatField(null=True, blank=True, validators=[MinValueValidator(-180), MaxValueValidator(180)])
    assistant = models.BooleanField("AI assistant", default=True, help_text="Lets the staff use the assistant, when the server has a key for it.")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name_plural = "companies"

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        new = self._state.adding
        super().save(*args, **kwargs)
        if new:
            from .departments import forget

            Department.objects.bulk_create(Department(company=self, key=r.value, name=r.label, about=ABOUT[r.value], position=n) for n, r in enumerate(STANDARD))
            forget(self.pk)


class CompanyLogo(models.Model):
    """Company logo. Stored in the database, so no file storage is required."""

    company = models.OneToOneField(Company, on_delete=models.CASCADE, related_name="logo_file")
    content_type = models.CharField(max_length=20)
    data = models.BinaryField()


class UserManager(BaseUserManager):
    def get_by_natural_key(self, username):
        return self.get(username__iexact=username)

    def create_user(self, phone=None, password=None, **extra):
        user = self.model(phone=phone, **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, username, email=None, password=None, **extra):
        # Superusers run the whole system from /admin/, so they belong to no company.
        # Only someone with access to the server can run this, so the address needs no code.
        taken = email and self.using(self._db).filter(email__iexact=email.strip()).first()
        if taken:  # one sentence on the terminal instead of a database error
            raise ValidationError(f"{email.strip()} already belongs to the account \"{taken.username or taken.name}\". Use another email, or leave it empty.")
        extra = {"name": username, "email_verified": bool(email), **extra}
        return self.create_user(password=password, username=username, email=email, is_staff=True, is_superuser=True, **extra)


class Role(models.TextChoices):
    """The owner and the departments every company starts with. Owners add their own, see Department."""

    OWNER = "owner", "Owner (MD)"
    IT_MANAGER = "it_manager", "IT manager"
    RESERVATION = "reservation", "Ticket reservation"
    CALL = "call", "Call"
    MESSENGER = "messenger", "Messenger"
    VIDEO = "video", "Video"
    STAFF = "staff", "Staff"


STANDARD = [r for r in Role if r != Role.OWNER]
ABOUT = {
    "it_manager": "Computers, printers, accounts and anything technical.",
    "reservation": "Tickets: booking, changing, cancelling.",
    "call": "Phone calls to and from customers.",
    "messenger": "Answers in chats and on social media.",
    "video": "Video calls, recordings and clips.",
    "staff": "Everything else in the office.",
}
MANAGERS = (Role.OWNER, Role.IT_MANAGER)


class Department(models.Model):
    """Where people work, and where tasks can be sent. Change it with departments.py."""

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="departments")
    key = models.CharField(max_length=12, editable=False)  # in User.role, Invitation.role and Task.desk
    name = models.CharField(max_length=40)
    about = models.CharField(max_length=120, blank=True)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["company", "key"], name="one_department_key"),
            models.UniqueConstraint(models.F("company"), Lower("name"), name="one_department_name"),
        ]

    def __str__(self):
        return self.name

    @property
    def fixed(self):
        """Its people are managers, so it is never removed. The name is free."""
        return self.key == Role.IT_MANAGER


class User(AbstractUser):
    Role = Role

    class Language(models.TextChoices):
        ENGLISH = "en"
        NEPALI = "ne"

    first_name = last_name = None
    # Login name of owners and admins, who can also use their email. Everyone else signs in with their email.
    username = models.CharField(max_length=40, null=True, blank=True, unique=True, validators=[username_validator], error_messages={"unique": "This username is taken."})
    email = models.EmailField(null=True, blank=True, unique=True)
    # Only verified addresses can reset the password.
    email_verified = models.BooleanField(default=False)
    phone = models.CharField(max_length=16, null=True, blank=True, unique=True, validators=[phone_validator])
    name = models.CharField(max_length=120)
    role = models.CharField(max_length=12, default=Role.STAFF)  # owner, or the key of a department
    language = models.CharField(max_length=2, choices=Language, default=Language.ENGLISH)
    last_seen = models.DateTimeField(null=True, editable=False)
    # Notification groups delivered silently, see core/notify.py.
    muted = models.JSONField(default=list, blank=True)
    about = models.CharField(max_length=160, blank=True)
    # Random part of the photo URL. Changes with every upload, which also busts caches.
    photo = models.CharField(max_length=32, blank=True, editable=False, db_index=True)
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="users", null=True, blank=True)

    USERNAME_FIELD = "username"
    REQUIRED_FIELDS = ["email"]
    objects = UserManager()

    def __str__(self):
        return f"{self.name} ({self.signs_in_with})" if self.signs_in_with else self.name

    def clean(self):
        self.email = (self.email or "").strip().lower() or None
        self.username = (self.username or "").strip().lower() or None
        self.phone = (self.phone or "").strip() or None

    def save(self, *args, **kwargs):
        User.clean(self)
        super().save(*args, **kwargs)

    def get_role_display(self):
        from .departments import label

        return label(self.company_id, self.role)

    @property
    def signs_in_with(self):
        """The login name shown to the user. Owners can use their email as well."""
        return (self.username if self.role == Role.OWNER or self.is_staff else None) or self.email or ""

    @property
    def manages(self):
        """Managers see all tasks and can invite and deactivate users."""
        return self.role in MANAGERS

    def may_manage(self, role):
        """Owners manage everyone. IT managers only manage non-managers."""
        return self.role == Role.OWNER or (self.role == Role.IT_MANAGER and role not in MANAGERS)

    def get_full_name(self):
        return self.name

    get_short_name = get_full_name


class ProfilePhoto(models.Model):
    """Profile photo as a square JPEG, stored in the database."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="profile_photo")
    data = models.BinaryField()


class ResetCode(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reset_codes")
    code_hash = models.CharField(max_length=128)
    tries = models.PositiveSmallIntegerField(default=0)
    used = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)


class Notification(models.Model):
    class Kind(models.TextChoices):
        TASK_NEW = "task_new"
        TASK_DESK = "task_desk"
        TASK_CHANGED = "task_changed"
        TASK_DONE = "task_done"
        TASK_COMMENT = "task_comment"
        TASK_ALARM = "task_alarm"
        TASK_LATE = "task_late"
        TASK_BLOCKED = "task_blocked"
        TASK_ALL = "task_all"
        TASK_REMOVED = "task_removed"
        TASK_TAKEN = "task_taken"
        TASK_PASSED = "task_passed"
        TASK_BACK = "task_back"
        TASK_REVIEW = "task_review"
        TASK_OK = "task_ok"
        TASK_RETURN = "task_return"
        TASK_FILE = "task_file"
        MAIL_NEW = "mail_new"
        MISSED_CALL = "missed_call"
        JOINED = "joined"
        EVENT_NEW = "event_new"
        EVENT_SOON = "event_soon"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=12, choices=Kind)
    params = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["user", "read_at"])]


class Room(models.Model):
    """A conversation: two people (direct), or everyone in the company (team)."""

    class Kind(models.TextChoices):
        DIRECT = "direct"
        TEAM = "team"

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="rooms")
    kind = models.CharField(max_length=6, choices=Kind)
    a = models.ForeignKey(User, on_delete=models.CASCADE, null=True, related_name="+")  # direct, the lower id
    b = models.ForeignKey(User, on_delete=models.CASCADE, null=True, related_name="+")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["a", "b"], name="one_direct_room"),
            models.UniqueConstraint(fields=["company"], condition=Q(kind="team"), name="one_team_room"),
        ]


class Message(models.Model):
    id = models.BigAutoField(primary_key=True)
    client_id = models.UUIDField(unique=True, default=uuid.uuid4)  # a retry is not a second message
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, related_name="+")
    text = models.TextField(max_length=2000, blank=True)  # empty only beside a photo, video or file
    media = models.CharField(max_length=5, choices=[("photo", "Photo"), ("video", "Video"), ("file", "File")], blank=True)
    media_name = models.CharField(max_length=150, blank=True)
    media_size = models.PositiveIntegerField(default=0)
    media_width = models.PositiveIntegerField(default=0)
    media_height = models.PositiveIntegerField(default=0)
    media_seconds = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-id"]
        indexes = [models.Index(fields=["room", "-id"])]


class Attachment(models.Model):
    """Attachment of a message, stored in the database."""

    message = models.OneToOneField(Message, on_delete=models.CASCADE, related_name="attachment")
    content_type = models.CharField(max_length=60)
    size = models.PositiveIntegerField()
    data = models.BinaryField()


class Reaction(models.Model):
    """Emoji reaction to a message or a profile photo."""

    SIGNS = ("❤️", "😂", "😮", "😢", "👍", "🙏")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    message = models.ForeignKey(Message, on_delete=models.CASCADE, null=True, related_name="reactions")
    person = models.ForeignKey(User, on_delete=models.CASCADE, null=True, related_name="photo_reactions")
    sign = models.CharField(max_length=8)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["user", "message"], name="one_reaction_per_message"),
            models.UniqueConstraint(fields=["user", "person"], name="one_reaction_per_photo"),
        ]


class Mark(models.Model):
    """Delivered and read position of a user in a conversation."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="marks")
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="marks")
    got_id = models.BigIntegerField(default=0)
    read_id = models.BigIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "room"], name="one_mark")]


class Call(models.Model):
    """A voice or video call, direct or company-wide. Only metadata is stored."""

    class State(models.TextChoices):
        RINGING = "ringing"
        ACTIVE = "active"
        ENDED = "ended"
        DECLINED = "declined"
        MISSED = "missed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="calls")
    room = models.ForeignKey(Room, on_delete=models.CASCADE, related_name="calls")
    caller = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    answered_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    video = models.BooleanField(default=False)
    state = models.CharField(max_length=8, choices=State, default=State.RINGING)
    created_at = models.DateTimeField(auto_now_add=True)
    answered_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class CallMember(models.Model):
    """Participant of a group call."""

    call = models.ForeignKey(Call, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    joined_at = models.DateTimeField()
    left_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["call", "user"], name="once_in_a_call")]


class PushDevice(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="devices")
    token = models.CharField(max_length=512, unique=True)  # of Expo, or of Firebase
    updated_at = models.DateTimeField(auto_now=True)


class WebDevice(models.Model):
    """Web push subscription of a browser."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="browsers")
    endpoint = models.CharField(max_length=600, unique=True)
    p256dh = models.CharField(max_length=120)
    auth = models.CharField(max_length=40)
    created_at = models.DateTimeField(auto_now_add=True)


class EmailCode(models.Model):
    email = models.EmailField(db_index=True)
    purpose = models.CharField(max_length=10)  # register or change
    user = models.ForeignKey(User, on_delete=models.CASCADE, null=True)
    code_hash = models.CharField(max_length=128)
    tries = models.PositiveSmallIntegerField(default=0)
    used = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)


class Invitation(models.Model):
    """Pending invitation. Only a hash of the token is stored."""

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="invitations")
    invited_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True)
    name = models.CharField(max_length=80)
    email = models.EmailField()
    phone = models.CharField(max_length=16, blank=True, validators=[phone_validator])
    role = models.CharField(max_length=12, default=Role.STAFF)  # owner, or the key of a department
    language = models.CharField(max_length=2, choices=User.Language, default=User.Language.ENGLISH)
    fingerprint = models.CharField(max_length=64, unique=True)
    sends = models.PositiveSmallIntegerField(default=0)
    sent_at = models.DateTimeField()
    delivered = models.BooleanField(default=False)
    expires_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    accepted_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["company", "email"], condition=Q(accepted_at=None), name="one_waiting_invitation")]

    def __str__(self):
        return self.name

    def get_role_display(self):
        from .departments import label

        return label(self.company_id, self.role)
