"""Sunrise, sunset and the day of the moon (tithi), which decide most festivals. Calculated here, nothing is asked."""
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache

import astronomy as sky

NEPAL = timezone(timedelta(hours=5, minutes=45))
KATHMANDU = sky.Observer(27.7172, 85.3240, 1300)
TITHI = ["Pratipada", "Dwitiya", "Tritiya", "Chaturthi", "Panchami", "Shashthi", "Saptami", "Ashtami", "Navami", "Dashami", "Ekadashi", "Dwadashi", "Trayodashi", "Chaturdashi"]
TITHI_NE = ["प्रतिपदा", "द्वितीया", "तृतीया", "चतुर्थी", "पञ्चमी", "षष्ठी", "सप्तमी", "अष्टमी", "नवमी", "दशमी", "एकादशी", "द्वादशी", "त्रयोदशी", "चतुर्दशी"]


def _time(moment):
    u = moment.astimezone(timezone.utc)
    return sky.Time.Make(u.year, u.month, u.day, u.hour, u.minute, u.second)


def _moment(t, zone=NEPAL):
    return t.Utc().replace(tzinfo=timezone.utc).astimezone(zone)


def tithi_at(moment):
    """1 to 30. 15 is the full moon, 30 the new moon."""
    return int(sky.MoonPhase(_time(moment)) // 12) + 1


@lru_cache(4096)
def sun(day, rises=True, place=None, zone=NEPAL):
    """When the sun rises or sets, or None near the poles."""
    where = sky.Observer(place[0], place[1], 0) if place else KATHMANDU
    found = sky.SearchRiseSet(sky.Body.Sun, where, sky.Direction.Rise if rises else sky.Direction.Set, _time(datetime(day.year, day.month, day.day, tzinfo=zone)), 1)
    return _moment(found, zone) if found else None


def moment_of(day, when):
    if when == "rise":
        return sun(day)
    if when == "set":
        return sun(day, False)
    hours = {"noon": 12, "midnight": 24}[when]
    return datetime(day.year, day.month, day.day, tzinfo=NEPAL) + timedelta(hours=hours)


@lru_cache(4096)
def tithi(day):
    """The tithi of a day is the one at sunrise."""
    return tithi_at(sun(day))


def tithi_name(n):
    if n in (15, 30):
        return ("Purnima", "पूर्णिमा") if n == 15 else ("Aunsi", "औंसी")
    k = (n - 1) % 15
    return TITHI[k], TITHI_NE[k]


def _sign(t):
    """The sign of the zodiac the sun is in, counted from the stars as Indian and Nepali calendars do. 0 is Mesh."""
    tilt = 23.853 + 0.013969 * (t.Utc().year + t.Utc().month / 12 - 2000)
    return int(((sky.SunPosition(t).elon - tilt) % 360) // 30)


@lru_cache(64)
def moons(year):
    """[(start, end, month)] of the moon months that begin from February of a year on, for 15 months.

    A month is named after the sign the sun enters in it: 11 Chaitra, 0 Baisakh, 1 Jestha ... An extra month
    (adhik mas), in which the sun enters none, has no festivals and is left out.
    """
    t, out = sky.SearchMoonPhase(0, _time(datetime(year, 2, 1, tzinfo=NEPAL)), 40), []
    for _ in range(15):
        end = sky.SearchMoonPhase(0, t.AddDays(20), 20)
        if _sign(t) != _sign(end):
            out.append((_moment(t), _moment(end), _sign(t)))
        t = end
    return out


def festival_day(start, end, n, when):
    """The day on which tithi n is there at the given moment. If it is never, the day in which it begins."""
    guess = (start + timedelta(days=(n - 1) * 0.984)).date()
    for step in range(-2, 4):
        day = guess + timedelta(days=step)
        at = moment_of(day, when)
        if start <= at < end and tithi_at(at) == n:
            return day
    return _moment(sky.SearchMoonPhase((n - 1) * 12 % 360, _time(start - timedelta(hours=2)), 32)).date()


def crescents(first, last):
    """[(month 1-12, first day)] of Islamic months, as the new moon is usually first seen in Nepal. The sighting decides."""
    known, t, out = date(2026, 3, 21), sky.SearchMoonPhase(0, _time(datetime(first.year, first.month, first.day, tzinfo=NEPAL) - timedelta(days=32)), 40), []
    while (born := _moment(t)).date() <= last:
        evening = born.date()
        while sun(evening, False) - born < timedelta(hours=20):
            evening += timedelta(days=1)
        day = evening + timedelta(days=1)
        out.append(((9 + round((day - known).days / 29.53)) % 12 + 1, day))  # known is the first day of Shawwal, the tenth
        t = sky.SearchMoonPhase(0, t.AddDays(20), 20)
    return out
