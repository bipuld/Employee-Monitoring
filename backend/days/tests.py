import json
from datetime import date, datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.core.cache import cache
from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APITestCase

from core.models import Company, Notification, User
from core.tests import as_, team

from . import bs, festivals, services, weather
from .festivals import of_year


NPT = ZoneInfo("Asia/Kathmandu")
at = lambda y, m, d, h=8, mi=1: datetime(y, m, d, h, mi, tzinfo=NPT)


class Dates(SimpleTestCase):
    def test_known_days(self):
        for ad, nepali in ((date(2026, 4, 14), (2083, 1, 1)), (date(2026, 12, 31), (2083, 9, 16)), (date(2015, 9, 20), (2072, 6, 3)), (date(2027, 4, 14), (2084, 1, 1)), (date(1943, 4, 14), (2000, 1, 1))):
            self.assertEqual((bs.to_bs(ad), bs.to_ad(*nepali)), (nepali, ad))

    def test_there_and_back(self):
        for n in range(0, 33000, 7):
            day = bs.START + timedelta(days=n)
            self.assertEqual(bs.to_ad(*bs.to_bs(day)), day)
        for wrong in ((2083, 9, 31), (2083, 13, 1), (1999, 1, 1)):
            self.assertRaises(ValueError, bs.to_ad, *wrong)

    def test_every_holiday_the_government_published_for_2083(self):
        """Nepal Gazette, 18 Falgun 2082."""
        listed = {
            "new-year": "2026-04-14", "buddha": "2026-05-01", "labour": "2026-05-01", "republic": "2026-05-29", "janai": "2026-08-28", "gai": "2026-08-29", "krishna": "2026-09-04", "teej": "2026-09-14", "constitution": "2026-09-19",
            "indra": "2026-09-25", "jitiya": "2026-10-04", "ghatasthapana": "2026-10-11", "fulpati": "2026-10-17", "dashami": "2026-10-21", "dashain-2": "2026-10-23", "laxmi": "2026-11-08", "bhai": "2026-11-11", "falgunanda": "2026-11-11",
            "tihar-end": "2026-11-12", "chhath": "2026-11-15", "disability": "2026-12-03", "yomari": "2026-12-24", "christmas": "2026-12-25", "tamu-lhosar": "2026-12-30", "prithvi": "2027-01-11", "maghe": "2027-01-15", "martyrs": "2027-01-30",
            "sonam": "2027-02-07", "saraswati": "2027-02-11", "democracy": "2027-02-19", "shivaratri": "2027-03-06", "women": "2027-03-08", "gyalpo": "2027-03-09", "holi": "2027-03-21", "holi-terai": "2027-03-22", "ghode": "2027-04-06",
        }
        found = {f["key"]: f["date"].isoformat() for f in festivals.of_year(2083)}
        self.assertEqual({k: found[k] for k in listed}, listed)
        for start, end in ((date(2026, 10, 17), 7), (date(2026, 11, 8), 5)):  # Dashain and Tihar without a gap
            off = {f["date"] for f in festivals.of_year(2083) if f["off"] == "all"}
            self.assertTrue(all(start + timedelta(days=n) in off for n in range(end)))

    def test_every_year_has_each_festival_once(self):
        for year in range(2080, 2090):
            keys = [f["key"] for f in festivals.of_year(year) if not f["key"].startswith("eid")]
            self.assertEqual(len(keys), len(set(keys)), year)
            self.assertTrue({"dashami", "bhai", "shivaratri", "holi", "teej", "buddha"} <= set(keys), year)
        self.assertTrue(all(f["expected"] for f in festivals.of_year(2084) if f["key"] in ("dashami", "bhai", "buddha")))
        self.assertFalse(any(f["expected"] for f in festivals.of_year(2084) if f["key"] in ("new-year", "christmas")))


class Calendar(APITestCase):
    def setUp(self):
        team(self)

    def add(self, me, **data):
        return as_(me).post("/api/calendar/events/", {"title": "Picnic", "date": "2027-01-20", **data}, format="json")

    def test_a_month_in_both_calendars(self):
        r = as_(self.cal).get("/api/calendar/?year=2083&month=9").data
        self.assertEqual((r["name_ne"], len(r["days"]), r["days"][0]["ad"]), ("पुस", 30, date(2026, 12, 16)))
        d = r["days"][26]
        self.assertEqual((d["day_ne"], d["off"], d["events"][0]["key"]), ("२७", True, "prithvi"))
        r = as_(self.cal).get("/api/calendar/?system=ad&year=2026&month=12").data
        self.assertEqual((r["name"], len(r["days"]), r["days"][30]["day"]), ("December", 31, 16))
        for bad in ("year=1800", "month=13", "year=x", "system=ad&year=9999&month=12", "system=ad&year=0"):
            self.assertEqual(as_(self.cal).get(f"/api/calendar/?{bad}").status_code, 400, bad)

    def test_who_sees_and_changes_what(self):
        own = self.add(self.cal).data
        self.assertEqual(self.add(self.cal, everyone=True).status_code, 400)
        shared = self.add(self.owner, title="Office closed", everyone=True, kind="holiday").data
        seen = lambda me: {e["title"] for d in as_(me).get("/api/calendar/?system=ad&year=2027&month=1").data["days"] for e in d["events"] if e["id"]}
        self.assertEqual((seen(self.cal), seen(self.owner), seen(self.vi), seen(self.stranger)), ({"Picnic", "Office closed"}, {"Office closed"}, {"Office closed"}, set()))
        url = lambda e: f"/api/calendar/events/{e['id']}/"
        self.assertEqual([as_(me).patch(url(own), {"title": "x"}, format="json").status_code for me in (self.owner, self.stranger, self.cal)], [404, 404, 200])
        self.assertEqual([as_(me).delete(url(shared)).status_code for me in (self.cal, self.stranger, self.it)], [403, 404, 204])

    def test_yearly_events_follow_their_own_calendar(self):
        self.add(self.owner, everyone=True, title="Founding day", date="2027-01-15", yearly="bs")  # 1 Magh 2083
        self.add(self.owner, everyone=True, title="Birthday", date="2024-02-29", yearly="ad")
        found = {e["title"]: e["date"] for e in services.happenings(self.company, date(2027, 5, 1), date(2028, 2, 20)) if e["id"]}
        self.assertEqual(found, {"Founding day": bs.to_ad(2084, 10, 1)})
        self.assertIn(date(2027, 2, 28), [e["date"] for e in services.happenings(self.company, date(2027, 2, 1), date(2027, 3, 1)) if e["id"]])

    def test_a_trip_covers_its_days(self):
        self.add(self.owner, everyone=True, title="Lumbini", date="2026-12-30", days=5)
        days = as_(self.cal).get("/api/calendar/?system=ad&year=2027&month=1").data["days"]
        self.assertEqual([any(e["title"] == "Lumbini" for e in d["events"]) for d in days[:4]], [True, True, True, False])

    def test_the_owner_moves_a_festival(self):
        url = "/api/calendar/festivals/2084/dashami/"
        self.assertEqual(as_(self.cal).put(url, {"date": "2027-10-09"}, format="json").status_code, 403)
        self.assertEqual(as_(self.owner).put(url, {"date": "2027-10-09"}, format="json").status_code, 204)
        find = lambda c: [(e["date"], e["moved"], e["expected"]) for e in services.happenings(c, date(2027, 10, 1), date(2027, 10, 30)) if e["key"] == "dashami"]
        self.assertEqual((find(self.company), find(self.stranger.company)), ([(date(2027, 10, 9), True, False)], [(date(2027, 10, 10), False, True)]))
        as_(self.owner).put(url, {"date": None}, format="json")
        self.assertEqual(find(self.company), [])
        as_(self.owner).delete(url)
        self.assertEqual(find(self.company)[0][0], date(2027, 10, 10))
        self.assertEqual(as_(self.owner).put("/api/calendar/festivals/2084/nothing/", {"date": None}, format="json").status_code, 404)

    def told(self, user=None):
        rows = Notification.objects.filter(kind="event_soon", **({"user": user} if user else {})).order_by("id")
        from core.notify import render

        return [render(n, n.user.language) for n in rows]

    def test_everyone_is_reminded_the_day_before_and_on_the_day(self):
        User.objects.filter(pk=self.vi.pk).update(language="ne")
        services.remind(at(2027, 1, 14, 7, 59))
        self.assertEqual(self.told(self.cal), [])
        for minute in range(3):
            services.remind(at(2027, 1, 14, 8, minute))
        self.assertEqual(self.told(self.cal), [("Tomorrow", "Maghe Sankranti (Maghi)")])
        self.assertEqual(self.told(self.vi), [("भोलि", "माघे संक्रान्ति (माघी)")])
        services.remind(at(2027, 1, 15, 13))
        self.assertEqual(self.told(self.cal)[-1], ("Today", "Maghe Sankranti (Maghi)"))
        self.assertEqual({n.user_id for n in Notification.objects.filter(kind="event_soon")}, {self.owner.pk, self.it.pk, self.cal.pk, self.vi.pk, self.stranger.pk})

    def test_other_countries_do_not_get_nepali_festivals(self):
        Company.objects.filter(pk=self.company.pk).update(country="US", time_zone="America/New_York")
        services.remind(datetime(2027, 1, 15, 15, tzinfo=NPT))
        services.remind(datetime(2027, 1, 15, 20, tzinfo=NPT))
        self.assertEqual(self.told(self.cal), [])

    def test_own_events_and_events_with_a_time(self):
        self.add(self.cal, title="Dentist", date="2027-01-20", time="15:00", remind=[0, 3])
        services.remind(at(2027, 1, 17))
        self.assertEqual((self.told(self.cal), self.told(self.owner)), ([("In 3 days", "Dentist")], []))
        for hour, minute in ((9, 0), (14, 20), (14, 31), (14, 32), (15, 1)):
            services.remind(at(2027, 1, 20, hour, minute))
        self.assertEqual(self.told(self.cal)[1:], [("Today", "Dentist"), ("Today at 15:00", "Dentist")])

    def test_a_new_event_is_told_at_once_and_only_once(self):
        with patch("days.views.timezone.localdate", return_value=date(2027, 1, 18)):
            self.add(self.owner, everyone=True, title="Staff dinner", date="2027-01-19")
        self.assertEqual(set(Notification.objects.filter(kind="event_new").values_list("user", flat=True)), {self.it.pk, self.cal.pk, self.vi.pk})
        services.remind(at(2027, 1, 18, 12))
        self.assertEqual(self.told(self.cal), [])
        services.remind(at(2027, 1, 19))
        self.assertEqual(self.told(self.cal), [("Today", "Staff dinner")])


def forecast(start, hours=60):
    row = lambda n: {"time": (start + timedelta(hours=n)).strftime("%Y-%m-%dT%H:%M:%SZ"), "data": {"instant": {"details": {"air_temperature": 10 + n % 12, "relative_humidity": 80.4, "wind_speed": 2.0}}, "next_1_hours": {"summary": {"symbol_code": "lightrain"}, "details": {"precipitation_amount": 0.5}}}}
    return [row(n) for n in range(hours)]


class Weather(APITestCase):
    def setUp(self):
        team(self)

    def test_the_office_weather_is_asked_once(self):
        self.assertFalse(as_(self.cal).get("/api/weather/").data["ready"])
        Company.objects.filter(pk=self.company.pk).update(city="Pokhara", latitude=28.21, longitude=83.99)
        self.cal.refresh_from_db()
        now = timezone.now().astimezone(ZoneInfo("UTC")).replace(minute=0, second=0, microsecond=0)
        with patch.object(weather, "ask", return_value=forecast(now)) as ask:
            r = [as_(self.cal).get("/api/weather/").data for _ in range(3)][-1]
        self.assertEqual((ask.call_count, r["ready"], r["place"], r["temperature"], r["high"], r["low"], r["humidity"], r["wind"], r["words"]), (1, True, "Pokhara", 10, 21, 10, 80, 7, "Light rain"))
        self.assertRegex(r["sunrise"], r"^0[5-7]:")

    def test_without_an_answer_it_says_so_and_rests(self):
        Company.objects.filter(pk=self.company.pk).update(latitude=28.21, longitude=83.99)
        self.cal.refresh_from_db()
        cache.clear()
        with patch.object(weather, "ask", side_effect=OSError) as ask:
            r = [as_(self.cal).get("/api/weather/") for _ in range(3)][-1]
        self.assertEqual((ask.call_count, r.status_code, r.data["ready"]), (1, 200, False))
        json.dumps(r.data)


class ControlPanel(APITestCase):
    def test_a_moved_festival_is_chosen_by_its_name(self):
        team(self)
        boss = User.objects.create_superuser(username="admin", email="admin@example.com", password="correct horse 1", company=self.company)
        self.client.force_login(boss)
        self.assertContains(self.client.get("/admin/days/moved/add/"), "Buddha")
        r = self.client.post("/admin/days/moved/add/", {"company": self.company.pk, "key": of_year(2083)[0]["key"], "year": 2083, "date": "2026-04-20"})
        self.assertEqual(r.status_code, 302)
        self.assertContains(self.client.get("/admin/days/moved/"), of_year(2083)[0]["title"])
