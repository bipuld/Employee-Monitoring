"""Email verification and company invitations."""
import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import generics, serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from . import codes, departments, mail
from .models import MANAGERS, Company, EmailCode, Invitation, User
from .regions import REGIONS, clean_phone
from .notify import notify
from .serializers import UserSerializer, check_password, logo_url, own_username
from .views import IsManager, signed_in

HOURS = 72
TICKET = "email-code"
A_DAY = 50  # invitations of one company
SENDS = 5  # of one invitation
CODE_MINUTES, CODE_TRIES, CODES_AN_HOUR = 10, 5, 5


def tidy(email):
    return serializers.EmailField(max_length=254).run_validation(email or "").strip().lower()


def owner_of(email):
    """Return the user who owns this address, either verified or used to sign in."""
    return User.objects.filter(email=email).filter(Q(email_verified=True) | Q(is_active=True)).first()


def give_email(user, email):
    """Assign a verified address, taking it from inactive accounts that never verified it."""
    User.objects.filter(email=email, email_verified=False).exclude(pk=user.pk).update(email=None)
    old = user.email if user.email_verified else None
    user.email, user.email_verified = email, True
    user.save(update_fields=["email", "email_verified"])
    if old and old != email and mail.ready():
        mail.later(old, "moved", user.language, name=user.name, who=mail.person(user))


# --- Codes ------------------------------------------------------------------


def send_code(email, purpose, language, user=None):
    fresh = EmailCode.objects.filter(email=email, created_at__gte=timezone.now() - timedelta(hours=1))
    if fresh.count() >= CODES_AN_HOUR:
        oldest = fresh.order_by("-created_at")[CODES_AN_HOUR - 1].created_at
        wait = max(1, round((oldest + timedelta(hours=1) - timezone.now()).total_seconds() / 60))
        raise ValidationError({"email": [f"Too many codes for this address. Try again in {wait} min, or use another one."], "wait": [str(wait)]})
    code = codes.make()
    entry = EmailCode.objects.create(email=email, purpose=purpose, user=user, code_hash=codes.hashed(code, email))
    ticket = signing.dumps(entry.pk, salt=TICKET)
    # Tell existing users by email instead of in the response, to avoid account enumeration.
    if purpose == "register" and owner_of(email):
        mail.later(email, "known", language, who=mail.person(owner_of(email)))
    else:
        mail.later(email, "code", language, code=code, who=mail.person(user) if user else None, mark=("code", entry.pk))
    return ticket


def use_code(email, purpose, code, user=None):
    """Codes are single-use, valid for ten minutes and allow five attempts. Only the latest is valid."""
    with transaction.atomic():
        entry = EmailCode.objects.select_for_update().filter(
            email=email, purpose=purpose, user=user, created_at__gte=timezone.now() - timedelta(minutes=CODE_MINUTES),
        ).order_by("-created_at").first()
        good = False
        if entry and not entry.used and entry.tries < CODE_TRIES:
            entry.tries += 1
            good = entry.used = codes.matches(code, email, entry.code_hash)
            entry.save(update_fields=["tries", "used"])
    if not good:
        raise ValidationError({"email_code": ["This code is wrong or too old."]})


class CodeSentView(APIView):
    """Delivery status of a code email, polled by the client."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "public"

    @extend_schema(request=inline_serializer("CodeTicket", {"ticket": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        try:
            pk = signing.loads(str(request.data.get("ticket", "")), salt=TICKET, max_age=CODE_MINUTES * 60)
        except signing.BadSignature:
            return Response({"failed": False})
        return Response({"failed": not EmailCode.objects.filter(pk=pk).exists()})


class RegisterCodeView(APIView):
    """Send a verification code before registering a company."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "code"

    @extend_schema(request=inline_serializer("RegisterCode", {"email": serializers.EmailField(), "language": serializers.CharField(required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        try:
            email = tidy(request.data.get("email"))
        except ValidationError as e:
            raise ValidationError({"email": e.detail}) from e
        if not mail.ready():
            return Response(status=204)
        return Response({"ticket": send_code(email, "register", str(request.data.get("language", "en")))})


class MyEmailView(APIView):
    """Change the email after verifying it. Requires the password, since this address can reset it."""

    throttle_scope = "login"

    @extend_schema(request=inline_serializer("MyEmail", {"email": serializers.EmailField(), "password": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        user = request.user
        if not user.check_password(str(request.data.get("password", ""))[:128]):
            raise ValidationError({"password": ["This is not your current password."]})
        try:
            email = tidy(request.data.get("email"))
        except ValidationError as e:
            raise ValidationError({"email": e.detail}) from e
        owner = owner_of(email)
        if owner and owner != user:
            raise ValidationError({"email": ["This email is already used."]})
        if not mail.ready():
            raise ValidationError({"email": ["Email is not set up on this server."]})
        return Response({"ticket": send_code(email, "change", user.language, user)})

    @extend_schema(request=inline_serializer("MyEmailCode", {"email": serializers.EmailField(), "email_code": serializers.CharField()}), responses=UserSerializer)
    def put(self, request):
        email = str(request.data.get("email", "")).strip().lower()
        use_code(email, "change", request.data.get("email_code"), request.user)
        owner = owner_of(email)
        if owner and owner != request.user:
            raise ValidationError({"email": ["This email is already used."]})
        with transaction.atomic():
            give_email(request.user, email)
        return Response(UserSerializer(request.user).data)


# --- Invitations ------------------------------------------------------------


def fingerprint(token):
    return hashlib.sha256(token.encode()).hexdigest()


def post_invitation(invitation, request):
    """Issue a new link and invalidate the previous one."""
    token = secrets.token_urlsafe(32)
    invitation.fingerprint, invitation.sends = fingerprint(token), invitation.sends + 1
    invitation.sent_at = timezone.now()
    invitation.expires_at = invitation.sent_at + timedelta(hours=HOURS)
    # Token goes in the URL fragment so it never reaches server logs.
    link = request.build_absolute_uri("/join") + f"#{token}"
    if settings.DEBUG and not (settings.WEB_APP / "index.html").is_file():
        link = link.replace(":8000/join", ":5173/join")  # while developing, the portal has its own address
    invitation.delivered = False
    invitation.save()
    if not mail.ready():
        return link  # no mail server yet: the manager passes the link on
    mail.later(
        invitation.email, "invite", invitation.language, link, company=invitation.company.name, name=invitation.name, by=request.user.name, role=invitation.get_role_display(), hours=HOURS,
        who=mail.person(request.user), mark=("invitation", invitation.fingerprint),
    )
    return ""


class InvitationSerializer(serializers.ModelSerializer):
    expired = serializers.SerializerMethodField()
    role_name = serializers.CharField(source="get_role_display", read_only=True)
    sending = serializers.SerializerMethodField()

    class Meta:
        model = Invitation
        fields = ["id", "name", "email", "phone", "role", "role_name", "language", "sent_at", "delivered", "sending", "expired"]
        read_only_fields = ["sent_at", "delivered"]

    def to_internal_value(self, data):
        country = self.context["request"].user.company.country
        return super().to_internal_value({**{k: data[k] for k in data}, **({"phone": clean_phone(data["phone"], country)} if data.get("phone") else {})})

    def get_sending(self, invitation) -> bool:
        return mail.ready() and not invitation.delivered and invitation.sent_at > timezone.now() - timedelta(minutes=3)

    def get_expired(self, invitation) -> bool:
        return invitation.expires_at < timezone.now()

    def validate_role(self, role):
        if not self.context["request"].user.may_manage(role):
            raise serializers.ValidationError("Only the owner can invite managers.")
        if not departments.known(self.context["request"].user.company_id, role, owner=True):
            raise serializers.ValidationError("Choose a department from the list.")
        return role

    def validate_email(self, email):
        email = email.strip().lower()
        if owner_of(email):
            raise serializers.ValidationError("This email is already used.")
        return email

    def validate_phone(self, phone):
        if phone and User.objects.filter(phone=phone).exists():
            raise serializers.ValidationError("This phone number is already used.")
        return phone


def waiting(company):
    return Invitation.objects.select_related("company").filter(company=company, accepted_at=None)


class InvitationsView(generics.ListCreateAPIView):
    permission_classes, serializer_class, pagination_class = [IsManager], InvitationSerializer, None

    def get_queryset(self):
        return waiting(self.request.user.company)

    def perform_create(self, serializer):
        company = self.request.user.company
        if Invitation.objects.filter(company=company, created_at__gte=timezone.now() - timedelta(days=1)).count() >= A_DAY:
            raise ValidationError({"detail": f"At most {A_DAY} invitations a day."})
        if waiting(company).filter(email=serializer.validated_data["email"]).exists():
            raise ValidationError({"email": ["This person is invited already. Send it again from the list."]})
        self.link = post_invitation(Invitation(company=company, invited_by=self.request.user, **serializer.validated_data), self.request)
        serializer.instance = waiting(company).get(email=serializer.validated_data["email"])


    def create(self, request, *args, **kwargs):
        """`link` is filled only while no mail server is set up, so the manager can pass it on."""
        answer = super().create(request, *args, **kwargs)
        answer.data["link"] = self.link
        return answer


class InvitationView(generics.DestroyAPIView):
    permission_classes, serializer_class = [IsManager], InvitationSerializer

    def get_queryset(self):
        return waiting(self.request.user.company)

    @extend_schema(request=None, responses=InvitationSerializer)
    def post(self, request, pk):
        invitation = self.get_object()
        if invitation.sends >= SENDS or timezone.now() - invitation.sent_at < timedelta(minutes=1):
            raise ValidationError({"detail": "Wait a minute before sending it again." if invitation.sends < SENDS else "Sent too often. Remove it and check the address."})
        if not request.user.may_manage(invitation.role):
            raise PermissionDenied("Only the owner can invite managers.")
        link = post_invitation(invitation, request)
        invitation.refresh_from_db()
        return Response({**self.get_serializer(invitation).data, "link": link})


GONE = {"detail": "This invitation was used, withdrawn or is too old. Ask for a new one."}


def by_token(token, lock=False):
    rows = Invitation.objects.select_for_update() if lock else Invitation.objects.select_related("company")
    found = rows.filter(fingerprint=fingerprint(str(token or "")), accepted_at=None, expires_at__gt=timezone.now()).first()
    if found is None:
        raise ValidationError(GONE)
    return found


class InvitationOpenView(APIView):
    """Invitation details for the join page. Read-only, so link scanners cannot consume it."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "public"

    @extend_schema(request=inline_serializer("InvitationToken", {"token": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        i = by_token(request.data.get("token"))
        return Response({"company": i.company.name, "logo": logo_url(i.company), "country": i.company.country, "name": i.name, "email": i.email, "phone": i.phone, "role": i.role, "role_name": i.get_role_display(), "language": i.language, "app": settings.APP_DOWNLOAD_URL})


class JoinView(APIView):
    """Create the account. Company, role and email come from the invitation, never from the request."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "login"

    @extend_schema(
        request=inline_serializer("Join", {"token": serializers.CharField(), "name": serializers.CharField(), "phone": serializers.CharField(), "password": serializers.CharField(), "language": serializers.CharField(required=False)}),
        responses=UserSerializer,
    )
    def post(self, request):
        class Body(serializers.ModelSerializer):
            password = serializers.CharField(max_length=128)

            class Meta:
                model = User
                fields = ["name", "phone", "password", "language"]

        with transaction.atomic():
            i = by_token(request.data.get("token"), lock=True)
            company = Company.objects.get(pk=i.company_id)
            body = Body(data={
                **{k: request.data.get(k) for k in ("name", "password")}, "language": request.data.get("language") or i.language,
                "phone": clean_phone(request.data["phone"], company.country if company.country in REGIONS else None) if request.data.get("phone") else None,
            })
            body.is_valid(raise_exception=True)
            if i.role == User.Role.OWNER:
                body.validated_data["username"] = own_username(request.data.get("username"))
            check_password(body.validated_data["password"], username=i.email, phone=body.validated_data["phone"], name=body.validated_data["name"], email=i.email)
            if owner_of(i.email):
                raise ValidationError(GONE)
            try:
                with transaction.atomic():
                    user = User.objects.create_user(company=company, role=i.role, **body.validated_data)
            except IntegrityError as e:
                raise ValidationError({"phone": ["This phone number is already used."]}) from e
            if i.delivered:  # only an email that really arrived proves the address
                give_email(user, i.email)
            else:
                User.objects.filter(email=i.email).update(email=None)  # closed and never proven, see owner_of
                user.email = i.email
                user.save(update_fields=["email"])
            i.accepted_at, i.fingerprint = timezone.now(), f"used-{i.pk}"
            i.save(update_fields=["accepted_at", "fingerprint"])
            notify(User.objects.filter(company=company, role__in=MANAGERS, is_active=True).exclude(pk=user.pk), "joined", name=user.name, role=user.get_role_display(), person=user.pk)
        return signed_in(user, 201)
