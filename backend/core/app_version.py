"""Latest Android app version, read from the version.json published next to the APK, and the QR code to get the app."""
import io
import json
import urllib.request

import segno
from django.conf import settings
from django.core.cache import cache
from django.http import HttpResponse
from django.views.decorators.http import require_safe
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

FRESH, REST = 600, 120
NONE = {"code": 0, "version": ""}


def ask(url):
    with urllib.request.urlopen(url, timeout=6) as answer:
        found = json.loads(answer.read(2000))
    return {"code": int(found["code"]), "version": str(found["version"])[:20]}


def newest():
    file = settings.APP_DOWNLOAD_URL
    if not file.startswith("https://"):
        return NONE
    found = cache.get("app-version")
    if found is None:
        try:
            found, keep = ask(file.rpartition("/")[0] + "/version.json"), FRESH
        except (OSError, ValueError, KeyError, TypeError):
            found, keep = NONE, REST
        cache.set("app-version", found, keep)
    return found


class AppView(APIView):
    """Public endpoint polled by installed apps to check for updates."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "public"

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({**newest(), "url": settings.APP_DOWNLOAD_URL})


def app_page(request):
    """Address of the page that gives each phone its own app."""
    return f"{settings.PUBLIC_URL or request.build_absolute_uri('/').rstrip('/')}/get"


@require_safe
def app_qr(request):
    """QR code of that page. A PNG, because mail programs do not show SVG."""
    image = io.BytesIO()
    segno.make(app_page(request), error="m", micro=False).save(image, kind="png", scale=10, border=4)
    return HttpResponse(image.getvalue(), content_type="image/png", headers={"Cache-Control": "public, max-age=3600"})
