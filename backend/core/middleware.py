from django.conf import settings
from django.utils import timezone

from . import rest
from .views import healthz


class HealthCheck:
    """Answer /healthz before host validation, since platforms probe it by internal address."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        timezone.deactivate()  # each request starts without the clock of the one before
        if request.path == "/healthz":
            return healthz(request)
        rest.visit()
        return self.get_response(request)


class ClientAddress:
    """Use Cloudflare's client IP for rate limiting, because X-Forwarded-For can be spoofed."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        address = request.META.get("HTTP_CF_CONNECTING_IP")
        if settings.BEHIND_CLOUDFLARE and address:
            request.META["HTTP_X_FORWARDED_FOR"] = address
        return self.get_response(request)
