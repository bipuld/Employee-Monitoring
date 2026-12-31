from django.conf import settings
from django.http import HttpResponse
from django.test import RequestFactory, SimpleTestCase, override_settings
from rest_framework.throttling import SimpleRateThrottle

from .middleware import ClientAddress


class Visitor(SimpleTestCase):
    def seen(self, **headers):
        found = []
        ident = SimpleRateThrottle.get_ident

        def view(request):
            found.append(ident(None, request))
            return HttpResponse()

        ClientAddress(view)(RequestFactory().get("/", **headers))
        return found[0]

    @override_settings(BEHIND_CLOUDFLARE=True, REST_FRAMEWORK={**settings.REST_FRAMEWORK, "NUM_PROXIES": 1})
    def test_a_made_up_address_does_not_count(self):
        self.assertEqual(self.seen(HTTP_X_FORWARDED_FOR="1.1.1.1, 10.0.0.1", HTTP_CF_CONNECTING_IP="203.0.113.7"), "203.0.113.7")

    @override_settings(BEHIND_CLOUDFLARE=False)
    def test_without_cloudflare_its_header_means_nothing(self):
        self.assertEqual(self.seen(HTTP_CF_CONNECTING_IP="203.0.113.7"), "127.0.0.1")
