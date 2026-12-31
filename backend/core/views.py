"""Accounts, company settings, notifications and the built portal."""
import secrets

import segno
from django.conf import settings
from django.db import connection, transaction
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import generics, serializers
from rest_framework.exceptions import PermissionDenied, Throttled, ValidationError
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework_simplejwt.views import TokenObtainPairView

from . import accounts, mail, rest
from .live import make_ticket, tell_many
from .models import CompanyLogo, PushDevice, User
from .serializers import CompanySerializer, NotificationSerializer, RegisterSerializer, UserSerializer, check_password, picture


class IsMember(BasePermission):
    """Any signed-in user of a company."""

    def has_permission(self, request, view):
        return bool(request.user.is_authenticated and request.user.company_id)


class IsManager(IsMember):
    """Owners and IT managers."""

    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.manages


class IsOwner(IsMember):
    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.role == User.Role.OWNER


# --- Account ----------------------------------------------------------------


class LoginSerializer(TokenObtainPairSerializer):
    def validate(self, attrs):
        typed = attrs[self.username_field]
        if accounts.is_locked(accounts.find(typed), typed):
            raise Throttled(detail="Too many wrong passwords.")
        return {**super().validate(attrs), "user": UserSerializer(self.user).data}


class LoginView(TokenObtainPairView):
    serializer_class = LoginSerializer
    throttle_scope = "login"


def signed_in(user, status=200):
    refresh = accounts.open_session(user)
    return Response({"access": str(refresh.access_token), "refresh": str(refresh), "user": UserSerializer(user).data}, status=status)


class RegisterView(APIView):
    """Register a company with its owner. Staff join by invitation."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "register"

    @extend_schema(request=RegisterSerializer, responses={201: UserSerializer})
    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return signed_in(serializer.save(), 201)


class AuthOptionsView(APIView):
    permission_classes, authentication_classes = [AllowAny], []

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({"email": mail.ready(), "roles": [{"value": r.value, "label": r.label} for r in User.Role]})


class ForgotView(APIView):
    """Send a reset code. The response is the same for unknown accounts."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "code"

    @extend_schema(request=inline_serializer("Forgot", {"username": serializers.CharField()}), responses={204: None})
    def post(self, request):
        typed = serializers.CharField(max_length=254).run_validation(request.data.get("username"))
        if wait := accounts.too_many(typed):
            raise ValidationError({"username": [f"Too many codes. Try again in {wait} min."]})
        accounts.forgot(accounts.find_any(typed))
        return Response(status=204)


class CheckCodeView(APIView):
    """Check a reset code and return a ticket for choosing the new password."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "login"

    @extend_schema(
        request=inline_serializer("CheckCode", {"username": serializers.CharField(), "code": serializers.CharField()}),
        responses=inline_serializer("ResetTicket", {"ticket": serializers.CharField()}),
    )
    def post(self, request):
        text = serializers.CharField(max_length=254)
        typed, code = (text.run_validation(request.data.get(k)) for k in ("username", "code"))
        user = accounts.use_code(accounts.find_any(typed), code)
        if user is None:
            raise ValidationError({"code": ["This code is wrong or too old."]})
        return Response({"ticket": accounts.reset_ticket(user)})


class ResetView(APIView):
    """Set a new password with the ticket from CheckCodeView and sign in."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "login"

    @extend_schema(
        request=inline_serializer("Reset", {"ticket": serializers.CharField(), "password": serializers.CharField()}),
        responses=UserSerializer,
    )
    def post(self, request):
        password = serializers.CharField(max_length=254).run_validation(request.data.get("password"))
        if "ticket" in request.data:
            user = accounts.use_ticket(serializers.CharField(max_length=1000).run_validation(request.data["ticket"]))
            if user is None:
                raise ValidationError({"ticket": ["This took too long. Ask for a new code."]})
            check_password(password, username=user.signs_in_with, phone=user.phone, name=user.name)
        else:  # app versions that send the code together with the password
            text = serializers.CharField(max_length=254)
            typed, code = (text.run_validation(request.data.get(k)) for k in ("username", "code"))
            check_password(password, username=typed)  # before the code, so a weak password costs no try
            user = accounts.use_code(accounts.find_any(typed), code)
            if user is None:
                raise ValidationError({"code": ["This code is wrong or too old."]})
        accounts.set_password(user, password)
        return signed_in(user)


class ChangePasswordView(APIView):
    throttle_scope = "login"

    @extend_schema(request=inline_serializer("ChangePassword", {"old": serializers.CharField(), "new": serializers.CharField()}), responses=UserSerializer)
    def post(self, request):
        text = serializers.CharField(max_length=128)
        old, new = (text.run_validation(request.data.get(k)) for k in ("old", "new"))
        if not request.user.check_password(old):
            raise ValidationError({"old": ["This is not your current password."]})
        check_password(new, username=request.user.signs_in_with, phone=request.user.phone, name=request.user.name)
        accounts.set_password(request.user, new)
        return signed_in(request.user)


class AuthenticatorView(APIView):
    """Set up an authenticator app for password resets."""

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({"on": request.user.totp_on})

    @extend_schema(request=inline_serializer("AuthenticatorStart", {"password": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        """Create a new secret. It becomes active after confirming a code (PUT)."""
        user = self.owner(request)
        if user.totp_on:
            return Response({"code": "already_on"}, status=409)
        user.totp_secret, user.totp_last = accounts.new_totp_secret(), 0
        user.save(update_fields=["totp_secret", "totp_last"])
        return Response({"secret": user.totp_secret, "qr": segno.make(accounts.totp_link(user), error="m").png_data_uri(scale=6, border=4)})

    @extend_schema(request=inline_serializer("AuthenticatorCode", {"code": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def put(self, request):
        code = serializers.CharField(max_length=10).run_validation(request.data.get("code"))
        if not request.user.totp_secret or not accounts.check_totp(request.user, code):
            raise ValidationError({"code": ["This code is wrong or too old."]})
        request.user.totp_on = True
        request.user.save(update_fields=["totp_on"])
        return Response({"on": True})

    @extend_schema(request=inline_serializer("AuthenticatorOff", {"password": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def delete(self, request):
        user = self.owner(request)
        user.totp_secret, user.totp_on = "", False
        user.save(update_fields=["totp_secret", "totp_on"])
        return Response({"on": False})

    @staticmethod
    def owner(request):
        if not request.user.check_password(serializers.CharField(max_length=128).run_validation(request.data.get("password"))):
            raise ValidationError({"password": ["This is not your current password."]})
        return request.user


class MeView(APIView):
    @extend_schema(responses=UserSerializer)
    def get(self, request):
        return Response(UserSerializer(request.user).data)

    @extend_schema(request=UserSerializer, responses=UserSerializer)
    def patch(self, request):
        serializer = UserSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        if {"name", "about"} & serializer.validated_data.keys():
            from .people import show

            show(user)
        return Response(serializer.data)


class CompanyView(APIView):
    def get_permissions(self):
        return [IsMember()] if self.request.method == "GET" else [IsOwner()]

    @extend_schema(responses=CompanySerializer)
    def get(self, request):
        return Response(CompanySerializer(request.user.company).data)

    @extend_schema(request=CompanySerializer, responses=CompanySerializer)
    def patch(self, request):
        serializer = CompanySerializer(request.user.company, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        company_changed(request.user.company)
        return Response(serializer.data)


def company_changed(company):
    """Notify clients about changed company branding."""
    tell_many((pk, {"type": "company"}) for pk in company.users.filter(is_active=True).values_list("pk", flat=True))


class CompanyLogoView(APIView):
    permission_classes = [IsOwner]

    @extend_schema(request=inline_serializer("Logo", {"logo": serializers.CharField()}), responses=CompanySerializer)
    def put(self, request):
        """Base64 PNG, JPEG or WebP, up to 1 MB. Clients resize it before upload."""
        kind, data = picture(request.data.get("logo"))
        company = request.user.company
        with transaction.atomic():
            CompanyLogo.objects.update_or_create(company=company, defaults={"content_type": kind, "data": data})
            company.logo = secrets.token_hex(16)
            company.save(update_fields=["logo"])
        company_changed(company)
        return Response(CompanySerializer(company).data)

    @extend_schema(responses=CompanySerializer)
    def delete(self, request):
        company = request.user.company
        CompanyLogo.objects.filter(company=company).delete()
        company.logo = ""
        company.save(update_fields=["logo"])
        company_changed(company)
        return Response(CompanySerializer(company).data)


def logo_file(request, token):
    found = get_object_or_404(CompanyLogo, company__logo=token)
    return HttpResponse(bytes(found.data), headers={"Content-Type": found.content_type, "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})


class MemberView(APIView):
    """Change a member's role or deactivate their account."""

    permission_classes = [IsManager]

    @extend_schema(
        request=inline_serializer("Member", {"role": serializers.ChoiceField(User.Role.choices, required=False), "is_active": serializers.BooleanField(required=False)}),
        responses=UserSerializer,
    )
    def patch(self, request, pk):
        me = request.user
        person = get_object_or_404(User, pk=pk, company=me.company_id)
        if person == me:
            raise ValidationError({"detail": "Ask another manager to change your own role."})
        role = serializers.ChoiceField(User.Role.choices).run_validation(request.data["role"]) if "role" in request.data else person.role
        active = serializers.BooleanField().run_validation(request.data["is_active"]) if "is_active" in request.data else person.is_active
        if not (me.may_manage(person.role) and me.may_manage(role)):
            raise PermissionDenied("Only the owner can do this.")
        if role != person.role and role != User.Role.OWNER and not person.email:
            raise ValidationError({"detail": f"{person.name} needs an email address first, because staff sign in with it."})
        person.role, person.is_active = role, active
        person.save(update_fields=["role", "is_active"])
        from .people import show

        show(person)
        return Response(UserSerializer(person).data)


# --- Notifications and devices ----------------------------------------------


class NotificationsView(generics.ListAPIView):
    permission_classes, serializer_class = [IsMember], NotificationSerializer

    def get_queryset(self):
        return self.request.user.notifications.all()

    def list(self, request, *args, **kwargs):
        answer = super().list(request, *args, **kwargs)
        answer.data["unread"] = request.user.notifications.filter(read_at=None).count()
        return answer

    @extend_schema(request=inline_serializer("ReadNotices", {"ids": serializers.ListField(child=serializers.IntegerField(), required=False)}), responses={204: None})
    def post(self, request):
        """Mark the given notifications, or all, as read."""
        rows = request.user.notifications.filter(read_at=None)
        if "ids" in request.data:
            rows = rows.filter(pk__in=serializers.ListField(child=serializers.IntegerField(), max_length=500).run_validation(request.data["ids"]))
        rows.update(read_at=timezone.now())
        return Response(status=204)


class PushDeviceView(APIView):
    @extend_schema(request=inline_serializer("PushToken", {"token": serializers.CharField()}), responses={204: None})
    def post(self, request):
        token = str(request.data.get("token", ""))
        if not token.startswith(("ExponentPushToken[", "ExpoPushToken[")) or len(token) > 200:
            raise ValidationError({"token": ["Not an Expo push token."]})
        # On a shared phone, the token belongs to the last signed-in user.
        PushDevice.objects.update_or_create(token=token, defaults={"user": request.user})
        return Response(status=204)

    @extend_schema(responses={204: None})
    def delete(self, request):
        request.user.devices.filter(token=str(request.data.get("token", ""))).delete()
        return Response(status=204)


class LiveTicketView(APIView):
    permission_classes = [IsMember]

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        return Response({"ticket": make_ticket(request.user)})


# --- Pages ------------------------------------------------------------------


def healthz(request):
    if not rest.database_known():
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        rest.database_answered()
    return JsonResponse({"ok": True, "app": "sms"})


def web_app(request, path=""):
    """Serve the built portal (`npm run build` in portal/)."""
    page = settings.WEB_APP / "index.html"
    if not page.is_file():
        if path:
            raise Http404
        return redirect("/api/docs/")
    response = HttpResponse(page.read_bytes(), content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "no-cache"
    return response
