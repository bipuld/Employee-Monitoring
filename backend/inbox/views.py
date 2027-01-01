import base64
import binascii
import re
from urllib.parse import urlencode

from django.core import signing
from django.db import IntegrityError, transaction
from django.http import Http404, HttpResponse
from django.shortcuts import redirect, render
from django.utils import timezone
from django.utils.http import content_disposition_header
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.views import IsMember

from . import box, google, servers
from .models import MailAccount

FOLDERS = ["inbox", "sent", "trash"]
folders = serializers.ChoiceField(FOLDERS)


class MailView(APIView):
    """Base view, always bound to the mailbox of the current user."""

    permission_classes = [IsMember]

    def account(self):
        row = MailAccount.objects.select_related("user__company").filter(user=self.request.user).first()
        if not row:
            raise box.MailProblem("off", "Connect your mailbox first.")
        if row.broken:
            raise box.MailProblem("reconnect", "Your mailbox is closed to us now. Connect it again.")
        return row

    def handle_exception(self, exc):
        if not isinstance(exc, box.MailProblem):
            return super().handle_exception(exc)
        if exc.code in ("refused", "reconnect"):
            MailAccount.objects.filter(user=self.request.user).update(broken=True)
        exc = Response({"code": exc.code, "detail": exc.detail}, status={"gone": 404, "off": 409, "reconnect": 409, "refused": 409, "recipient": 400, "big": 413, "limit": 429}.get(exc.code, 502))
        exc.exception = True
        return exc


class ConnectView(MailView):
    """Mailbox status, connect and disconnect."""

    def get_throttles(self):
        self.throttle_scope = "login" if self.request.method == "POST" else None
        return super().get_throttles()

    def state(self, user):
        row, domain = MailAccount.objects.filter(user=user).first(), user.company.email_domain
        mine = user.email or ""
        return Response({
            "domain": domain, "address": row.address if row else mine,
            "google": google.ready(), "server": row.imap_host if row else "", "connected": bool(row), "broken": bool(row and row.broken), "checked_at": row.checked_at if row else None,
        })

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return self.state(request.user)

    @extend_schema(request=inline_serializer("MailConnect", {"address": serializers.EmailField(), "password": serializers.CharField(), "server": serializers.CharField(required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        """Connect any mailbox with its address and password. The server is found from the address."""
        address = serializers.EmailField(max_length=254).run_validation(request.data.get("address")).lower()
        password = serializers.CharField(max_length=200, trim_whitespace=False).run_validation(request.data.get("password"))
        server = str(request.data.get("server") or "").strip().lower()
        if server and not servers.NAME.fullmatch(server):
            raise ValidationError({"server": ["A name such as mail.yourcompany.com."]})
        try:
            imap, smtp, elsewhere = box.connect(address, password, server)
        except box.MailProblem as e:
            raise ValidationError({"password" if e.code == "refused" else "server": [e.detail]}) from e
        google_app = imap == servers.KNOWN["google"][0][0]
        self.keep(request.user, address, "password", password.replace(" ", "") if google_app else password, imap, smtp)
        answer = self.state(request.user)
        # The domain also has a mailbox at another service, and that one gets the new mail.
        answer.data["elsewhere"] = elsewhere
        return answer

    def keep(self, user, address, kind, secret, imap, smtp):
        box.forget(user.pk)
        try:
            with transaction.atomic():
                MailAccount.objects.update_or_create(user=user, defaults={"address": address, "kind": kind, "imap_host": imap, "smtp_host": smtp, "secret": box.seal(secret), "broken": False, "last_uid": 0, "validity": 0, "checked_at": timezone.now()})
        except IntegrityError as e:  # twice at the same moment
            raise ValidationError({"detail": "Try again."}) from e

    @extend_schema(responses={204: None})
    def delete(self, request):
        row = MailAccount.objects.filter(user=request.user).first()
        if row:
            row.delete()
            box.forget(request.user.pk)
            if row.kind == "google":
                google.give_back(row.secret)
        return Response(status=204)


class GoogleView(ConnectView):
    """Connect a mailbox by signing in with Google.

    POST gives the address of Google's page. Google returns to google_back, which hands the code to the portal
    or the app, and they finish with PUT. So the code only counts for the signed-in user who began: a link
    sent to someone else cannot connect their mailbox to a stranger's account.
    """

    http_method_names = ["post", "put"]

    def handle_exception(self, exc):
        # An existing mailbox still works when a new sign-in fails.
        return MailView.handle_exception(self, ValidationError({"detail": exc.detail}) if isinstance(exc, box.MailProblem) else exc)

    @extend_schema(request=inline_serializer("GoogleAsk", {"app": serializers.BooleanField(required=False)}), responses=OpenApiTypes.OBJECT)
    def post(self, request):
        user = request.user
        if not google.ready():
            raise ValidationError({"detail": "Signing in with Google is not set up on this server."})
        hint = MailAccount.objects.filter(user=user).values_list("address", flat=True).first() or user.email or ""
        return Response({"url": google.ask_url(user, google.back_url(request), request.data.get("app") is True, hint)})

    @extend_schema(request=inline_serializer("GoogleCode", {"code": serializers.CharField(), "state": serializers.CharField()}), responses=OpenApiTypes.OBJECT)
    def put(self, request):
        user = request.user
        text = serializers.CharField(max_length=2000)
        code, state = text.run_validation(request.data.get("code")), google.read_state(text.run_validation(request.data.get("state")))
        if not state or state[0] != user.pk:
            raise ValidationError({"detail": "This took too long, or it was begun by someone else. Try again."})
        if not google.ready():
            raise ValidationError({"detail": "Signing in with Google is not set up on this server."})
        address, keep, token = google.finish(code, google.back_url(request))
        imap, smtp = servers.KNOWN["google"][0]
        box.hang_up(box.dial(imap, address, token=token))
        self.keep(user, address, "google", keep, imap, smtp)
        return self.state(user)


def google_back(request):
    """Where Google returns to. Nothing is connected here, see GoogleView."""
    state = google.read_state(request.GET.get("state", ""))
    if not state:
        return render(request, "inbox/back.html", {"link": "", "failed": True}, status=400)
    given = {"state": request.GET["state"], **({"code": request.GET["code"]} if request.GET.get("code") else {"refused": "1"})}
    query = urlencode(given)
    answer = render(request, "inbox/back.html", {"link": f"staffmanagement://mail?{query}"}) if state[1] else redirect(f"/mail?{query}")
    answer.headers["Referrer-Policy"], answer.headers["Cache-Control"] = "no-referrer", "no-store"
    return answer


class ListView(MailView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        ask = request.query_params
        before = ask.get("before", "0")
        return Response(box.listing(self.account(), folders.run_validation(ask.get("folder", "inbox")), ask.get("q", "").strip()[:100], int(before[:12]) if before.isdecimal() else 0))


class OneView(MailView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, folder, uid):
        mail = box.read(self.account(), folders.run_validation(folder), uid, request.query_params.get("pictures") == "1")
        for f in mail["files"]:
            f["url"] = f"/api/mail/file/{signing.dumps([request.user.pk, folder, uid, f['n']], salt=SECRET)}/"
        return Response(mail)

    @extend_schema(request=inline_serializer("MailMark", {"seen": serializers.BooleanField(required=False), "star": serializers.BooleanField(required=False)}), responses={204: None})
    def patch(self, request, folder, uid):
        yes = serializers.BooleanField()
        marks = {k: yes.run_validation(request.data[k]) for k in ("seen", "star") if k in request.data}
        box.mark(self.account(), folders.run_validation(folder), uid, **marks)
        return Response(status=204)

    @extend_schema(responses={204: None})
    def delete(self, request, folder, uid):
        if folder not in ("inbox", "sent"):
            raise ValidationError({"detail": "It is in the bin already."})
        box.throw_away(self.account(), uid, folder)
        return Response(status=204)


SECRET, LINK_SECONDS = "mail-file", 1800


def mail_file(request, token):
    """Download an attachment through a signed link, valid for 30 minutes."""
    try:
        user, folder, uid, n = signing.loads(token, salt=SECRET, max_age=LINK_SECONDS)
        account = MailAccount.objects.select_related("user__company").get(user=user, user__is_active=True, broken=False)
        name, data = box.file(account, folder, uid, n)
    except (signing.BadSignature, MailAccount.DoesNotExist) as e:
        raise Http404 from e
    except box.MailProblem as e:
        return HttpResponse(e.detail, status=404 if e.code == "gone" else 502, content_type="text/plain")
    # Always sent as a download, so attachments cannot run on this origin.
    answer = HttpResponse(data, content_type="application/octet-stream")
    answer.headers["Content-Disposition"] = content_disposition_header(True, re.sub(r"[\x00-\x1f/\\]", "_", name) or "file")
    answer.headers["X-Content-Type-Options"], answer.headers["Cache-Control"] = "nosniff", "private, no-store"
    return answer


class FileSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    data = serializers.CharField(trim_whitespace=False)

    def validate(self, file):
        try:
            data = base64.b64decode(file["data"], validate=True)
        except (binascii.Error, ValueError) as e:
            raise ValidationError("This file could not be read.") from e
        return re.sub(r"[\x00-\x1f/\\\\]", "_", file["name"]), data


class SendSerializer(serializers.Serializer):
    to = serializers.ListField(child=serializers.EmailField(), min_length=1, max_length=20)
    cc = serializers.ListField(child=serializers.EmailField(), max_length=20, default=list)
    bcc = serializers.ListField(child=serializers.EmailField(), max_length=20, default=list)
    subject = serializers.CharField(max_length=250, allow_blank=True, default="")
    text = serializers.CharField(max_length=50_000)
    folder = serializers.ChoiceField(FOLDERS, required=False)
    uid = serializers.IntegerField(min_value=1, required=False)
    forward = serializers.BooleanField(default=False)
    files = FileSerializer(many=True, default=list, max_length=10)

    def validate_files(self, files):
        if sum(len(data) for _, data in files) > box.MOST_FILES:
            raise ValidationError("The files are larger than 10 MB together.")
        return files

    def validate_subject(self, text):
        return " ".join(text.split())


class SendView(MailView):
    throttle_scope = "mail"
    most = box.MOST_FILES * 4 // 3 + 1024 * 1024  # the files as base64, and the text

    def initial(self, request, *args, **kwargs):
        """Django's own limit for a request is too small for files. This one is only lifted for who is signed in."""
        super().initial(request, *args, **kwargs)
        raw = request._request
        raw._body = raw.read(self.most + 1)
        if len(raw._body) > self.most:
            raise ValidationError({"files": ["The files are larger than 10 MB together."]})

    @extend_schema(request=SendSerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        body = SendSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        d = body.validated_data
        about = {"folder": d["folder"], "uid": d["uid"]} if d.get("uid") and d.get("folder") else None
        account = self.account()
        refused, sender = box.send(account, d["to"], d["cc"], d["subject"], d["text"], about, d["bcc"], d["files"], d["forward"])
        # Another sender than the own address is told to the person.
        return Response({"refused": refused, "sender": "" if sender == account.address else sender})
