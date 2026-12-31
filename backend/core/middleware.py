from django.conf import settings
from django.utils import timezone

from . import rest
from .views import healthz


class HealthCheck:
    """Answers /healthz before the host name is checked, because a hosting company may ask by an inner address."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        timezone.deactivate()  # each request starts without the clock of the one before
        if request.path == "/healthz":
            return healthz(request)
        rest.visit()
        return self.get_response(request)


class ClientAddress:
    """The limits on sign-in count for each address. Behind Cloudflare only its own header is true, the usual one can be made up."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        address = request.META.get("HTTP_CF_CONNECTING_IP")
        if settings.BEHIND_CLOUDFLARE and address:
            request.META["HTTP_X_FORWARDED_FOR"] = address
        return self.get_response(request)
