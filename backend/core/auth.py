from django.utils import timezone
from drf_spectacular.contrib.rest_framework_simplejwt import SimpleJWTScheme
from rest_framework_simplejwt.authentication import JWTAuthentication

from .regions import zone


class CompanyAuth(JWTAuthentication):
    """JWT authentication that also activates the company's time zone."""

    def authenticate(self, request):
        found = super().authenticate(request)
        if found and found[0].company_id:
            timezone.activate(zone(found[0].company))
        return found


class Scheme(SimpleJWTScheme):
    """Lets /api/docs/ sign in with a token."""

    target_class, name = CompanyAuth, "token"
