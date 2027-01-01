import base64
import binascii
import re

from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework import serializers

from . import mail
from .models import Company, Notification, User
from .notify import CAN_MUTE, GROUP_OF, render
from .regions import REGIONS, clean_phone, known_zone


DOMAIN = re.compile(r"(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}")
PUBLIC_MAIL = {"gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "icloud.com", "proton.me", "protonmail.com"}


def check_password(password, **who):
    try:
        validate_password(password, User(**who))
    except DjangoValidationError as e:
        raise serializers.ValidationError({"password": e.messages})


def jpeg(text):
    """Bytes of a base64 JPEG."""
    try:
        data = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise serializers.ValidationError("Not base64.")
    if not data.startswith(b"\xff\xd8\xff"):
        raise serializers.ValidationError("Not a JPEG.")
    return data


def picture_type(data):
    """Content type of a picture, from its content, or an empty string."""
    return "image/png" if data.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg" if data.startswith(b"\xff\xd8\xff") else "image/webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else ""


def picture(text):
    """Decode a base64 image. The type is detected from its content, not the declared one."""
    try:
        data = base64.b64decode(str(text or "").rpartition(",")[2], validate=True)
    except (binascii.Error, ValueError):
        raise serializers.ValidationError({"logo": ["Not a picture."]})
    kind = picture_type(data)
    if not kind:
        raise serializers.ValidationError({"logo": ["Use a PNG, JPEG or WebP picture."]})
    if len(data) > 1024 * 1024:
        raise serializers.ValidationError({"logo": ["At most 1 MB."]})
    return kind, data


class CleanPhones:
    """Phone field that accepts common formats and normalises them."""

    def to_internal_value(self, data):
        who = getattr(self.context.get("request"), "user", None)
        country = data.get("country") or getattr(getattr(who, "company", None), "country", None) or settings.DEFAULT_COUNTRY
        given = {"phone": clean_phone(data["phone"], country if country in REGIONS else None)} if isinstance(data.get("phone"), str) else {}
        return super().to_internal_value({**{k: data[k] for k in data}, **given})


def check_zone(name):
    if name and not known_zone(name):
        raise serializers.ValidationError("Unknown time zone.")
    return name


def logo_url(company):
    return f"/api/logo/{company.logo}/" if company and company.logo else ""


def own_username(name, user=None):
    """Username, only used by owners and admins."""
    if user and not (user.role == User.Role.OWNER or user.is_staff):
        raise serializers.ValidationError("Staff sign in with their email.")
    name = str(name or "").strip().lower()
    if not name:
        raise serializers.ValidationError("Choose a username.")
    if User.objects.filter(username=name).exclude(pk=user and user.pk).exists():
        raise serializers.ValidationError("This username is taken.")
    return name


class UserSerializer(serializers.ModelSerializer):
    company_name = serializers.CharField(source="company.name", read_only=True, default="")
    country = serializers.CharField(source="company.country", read_only=True, default="NP")
    role_name = serializers.CharField(source="get_role_display", read_only=True)
    manages = serializers.BooleanField(read_only=True)
    photo = serializers.SerializerMethodField()
    company_logo = serializers.SerializerMethodField()
    company_accent = serializers.CharField(source="company.accent", read_only=True, default="")
    signs_in_with = serializers.CharField(read_only=True)
    phone = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "name", "phone", "email", "email_verified", "role", "role_name", "manages", "language", "company_name", "company_logo", "company_accent", "country", "about", "photo", "muted", "username", "signs_in_with"]
        read_only_fields = ["email", "email_verified", "role"]

    def get_photo(self, user) -> str:
        return f"/api/photo/{user.photo}/" if user.photo else ""

    def get_company_logo(self, user) -> str:
        return logo_url(user.company)

    def get_phone(self, user) -> str:
        return user.phone or ""

    def validate_username(self, name):
        return own_username(name, self.instance)

    def validate_muted(self, groups):
        if not isinstance(groups, list) or any(g not in CAN_MUTE for g in groups):
            raise serializers.ValidationError("Unknown group.")
        return sorted(set(groups))


class RegisterSerializer(CleanPhones, serializers.ModelSerializer):
    """A new company and its owner."""

    company_name = serializers.CharField(max_length=120)
    country = serializers.ChoiceField(choices=[(c, r.name) for c, r in REGIONS.items()], required=False)
    time_zone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, max_length=128)
    email = serializers.EmailField()
    email_code = serializers.CharField(required=False, allow_blank=True, write_only=True, max_length=10)

    class Meta:
        model = User
        fields = ["company_name", "name", "username", "phone", "email", "email_code", "password", "language", "country", "time_zone"]
        extra_kwargs = {"username": {"required": True, "allow_null": False, "allow_blank": False}, "phone": {"required": True, "allow_null": False, "allow_blank": False}}

    def validate_username(self, name):
        return own_username(name)

    def validate_time_zone(self, name):
        # Detected by the browser, not typed. Fall back to the country default instead of blocking the sign-up.
        return name if known_zone(name) else ""

    def validate(self, data):
        email, code = data.pop("email", "").strip().lower(), data.pop("email_code", "")
        if mail.ready():  # everyone who opens a company proves an address
            data["proof"] = (email, code)
        elif User.objects.filter(email=email).exists():
            raise serializers.ValidationError({"email": ["This email is already used."]})
        else:
            data["email"] = email
        check_password(data["password"], username=data["username"], phone=data["phone"], name=data["name"])
        return data

    def create(self, data):
        from . import invites

        proof = data.pop("proof", None)
        if proof:
            # Outside the transaction, so failed attempts are still counted.
            invites.use_code(proof[0], "register", proof[1])
            if invites.owner_of(proof[0]):
                raise serializers.ValidationError({"email_code": ["This code is wrong or too old."]})
        with transaction.atomic():
            # Preset the mail domain from the owner's address.
            domain = (proof[0] if proof else data["email"]).rpartition("@")[2]
            company = Company.objects.create(
                name=data.pop("company_name"), country=data.pop("country", settings.DEFAULT_COUNTRY), time_zone=data.pop("time_zone", ""),
                phone=data["phone"], email_domain="" if domain in PUBLIC_MAIL else domain,
            )
            user = User.objects.create_user(company=company, role=User.Role.OWNER, **data)
            if proof:
                invites.give_email(user, proof[0])
        return user


class CompanySerializer(CleanPhones, serializers.ModelSerializer):
    logo = serializers.SerializerMethodField()

    class Meta:
        model = Company
        fields = ["name", "phone", "country", "time_zone", "email_domain", "mail_provider", "about", "website", "email", "address", "city", "latitude", "longitude", "logo", "accent", "assistant"]
        extra_kwargs = {"time_zone": {"validators": [check_zone]}}

    def get_logo(self, company) -> str:
        return logo_url(company)

    def validate_website(self, text):
        text = text.strip().removeprefix("https://").removeprefix("http://").rstrip("/")
        if text and not DOMAIN.fullmatch(text.partition("/")[0].lower()):
            raise serializers.ValidationError("An address such as www.example.com.")
        return text

    def validate(self, data):
        if ("latitude" in data) != ("longitude" in data) or (data.get("latitude") is None) != (data.get("longitude") is None):
            raise serializers.ValidationError({"city": ["The place needs both numbers."]})
        return data

    def validate_email_domain(self, text):
        domain = text.strip().lower().rpartition("@")[2]
        if domain and not DOMAIN.fullmatch(domain):
            raise serializers.ValidationError("A domain such as example.com.")
        if domain in PUBLIC_MAIL:
            raise serializers.ValidationError("This domain is open to everyone. Use the company's own.")
        return domain


class NotificationSerializer(serializers.ModelSerializer):
    title = serializers.SerializerMethodField()
    body = serializers.SerializerMethodField()
    task = serializers.SerializerMethodField()
    person = serializers.SerializerMethodField()
    day = serializers.SerializerMethodField()
    group = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = ["id", "kind", "group", "title", "body", "task", "person", "day", "created_at", "read_at"]

    def get_group(self, n) -> str:
        return GROUP_OF.get(n.kind, "tasks")

    def get_task(self, n) -> int | None:
        return n.params.get("task")

    def get_day(self, n) -> str | None:
        return n.params.get("day")

    def get_person(self, n) -> int | None:
        return n.params.get("person")

    def get_title(self, n) -> str:
        return render(n, self.context["request"].user.language)[0]

    def get_body(self, n) -> str:
        return render(n, self.context["request"].user.language)[1]
