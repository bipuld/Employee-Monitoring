import io
import tempfile
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase

import live
import live_server

LINK = "postgresql://me:old@db.example.com/shop?sslmode=require"
SERVICE = {"id": "srv-1", "name": "staff-management-system", "ownerId": "tea-1", "serviceDetails": {"url": "https://x.example.com"}}


class LiveTool(SimpleTestCase):
    def test_a_link_or_only_the_new_password(self):
        self.assertEqual(live.link_from(LINK + LINK, ""), LINK)
        self.assertEqual(live.link_from("", LINK), LINK)
        self.assertEqual(live.link_from("n/w@1", LINK), LINK.replace("old", "n%2Fw%401"))
        self.assertEqual(live.link_from("only-a-password", ""), "")

    def test_only_a_working_link_is_saved_and_the_key_stays(self):
        with tempfile.TemporaryDirectory() as folder, patch("live.FILE", Path(folder) / ".env.live"):
            live.save(RENDER_API_KEY="k")
            with patch("live.secret", side_effect=["nonsense", LINK, LINK]), patch("live.works", side_effect=[None, ("me", "shop")]), redirect_stdout(io.StringIO()) as out:
                live.setup()
            self.assertEqual(live.saved(), {"RENDER_API_KEY": "k", "DATABASE_URL": LINK})
        self.assertIn("Connected as me to shop", out.getvalue())
        self.assertNotIn("old", out.getvalue())

    def test_logs_are_in_order_and_cannot_control_the_terminal(self):
        logs = [{"id": "2", "timestamp": "2026-01-01T00:00:02Z", "message": "second\x1b[2J\x07"}, {"id": "1", "timestamp": "2026-01-01T00:00:01Z", "message": "first"}]
        with patch("live_server.call", side_effect=[[{"service": SERVICE}], {"logs": logs}]) as api, redirect_stdout(io.StringIO()) as out:
            live_server.run(["logs", "error"], "k")
        self.assertEqual(api.call_args.kwargs["text"], "error")
        self.assertEqual(out.getvalue().splitlines()[:2], ["2026-01-01 00:00:01 first", "2026-01-01 00:00:02 second"])

    def test_a_restart_needs_a_yes(self):
        for typed, calls in (("no", 1), ("yes", 2)):
            with patch("live_server.call", return_value=[{"service": SERVICE}]) as api, patch("builtins.input", return_value=typed), redirect_stdout(io.StringIO()):
                try:
                    live_server.run(["restart"], "k")
                except SystemExit:
                    pass
            self.assertEqual(api.call_count, calls)
