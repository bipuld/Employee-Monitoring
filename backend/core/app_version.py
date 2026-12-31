"""The newest version of the Android app. GitHub puts version.json next to the file that staff download."""
import json
import urllib.request

from django.conf import settings
from django.core.cache import cache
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
    """Asked by every installed app, also before anybody has signed in."""

    permission_classes, authentication_classes, throttle_scope = [AllowAny], [], "public"

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response({**newest(), "url": settings.APP_DOWNLOAD_URL})
