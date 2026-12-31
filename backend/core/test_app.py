from unittest.mock import patch

from django.core.cache import cache
from django.test import override_settings
from rest_framework.test import APITestCase

LINK = "https://files.example.com/app/staff.apk"


class AppVersion(APITestCase):
    def setUp(self):
        cache.delete("app-version")
        self.addCleanup(cache.delete, "app-version")

    @override_settings(APP_DOWNLOAD_URL=LINK)
    def test_says_the_newest_version_and_asks_only_once(self):
        with patch("core.app_version.ask", return_value={"code": 9, "version": "1.0.9"}) as ask:
            for _ in range(2):
                self.assertEqual(self.client.get("/api/app/").data, {"code": 9, "version": "1.0.9", "url": LINK})
        ask.assert_called_once_with("https://files.example.com/app/version.json")

    @override_settings(APP_DOWNLOAD_URL=LINK)
    def test_no_answer_means_no_update(self):
        with patch("core.app_version.ask", side_effect=OSError):
            self.assertEqual(self.client.get("/api/app/").data["code"], 0)

    @override_settings(APP_DOWNLOAD_URL="")
    def test_without_an_app(self):
        with patch("core.app_version.ask") as ask:
            self.assertEqual(self.client.get("/api/app/").data, {"code": 0, "version": "", "url": ""})
        ask.assert_not_called()
