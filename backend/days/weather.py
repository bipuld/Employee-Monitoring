"""The weather at the office, from the Norwegian Meteorological Institute (api.met.no).

Free, also for a product that is sold, as long as it is named (licence CC BY 4.0) and not asked too often. So the
server asks, at most once in half an hour for each place, and keeps the answer. It wants to know whom to contact
about a busy server: WEATHER_CONTACT in .env, an address or a web page. Only the place is sent.
"""
import json
import logging
import urllib.request
from datetime import datetime, timedelta

from django.conf import settings
from django.core.cache import cache

from . import sky

log = logging.getLogger(__name__)
URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat={:.2f}&lon={:.2f}"
FRESH, KEEP, REST = 30 * 60, 6 * 3600, 5 * 60
WORDS = {
    "clearsky": "Clear sky", "fair": "Mostly clear", "partlycloudy": "Partly cloudy", "cloudy": "Cloudy", "fog": "Fog", "lightrain": "Light rain", "rain": "Rain", "heavyrain": "Heavy rain",
    "lightrainshowers": "Light showers", "rainshowers": "Showers", "heavyrainshowers": "Heavy showers", "lightsleet": "Light sleet", "sleet": "Sleet", "lightsnow": "Light snow", "snow": "Snow", "heavysnow": "Heavy snow",
}


def words(symbol):
    base = symbol.partition("_")[0]
    if "thunder" in base:
        return "Thunderstorm"
    return WORDS.get(base) or ("Sleet" if "sleet" in base else "Snow" if "snow" in base else "Rain" if "rain" in base else "")


def ask(lat, lon):
    contact = f" {settings.WEATHER_CONTACT}" if settings.WEATHER_CONTACT else ""
    request = urllib.request.Request(URL.format(lat, lon), headers={"User-Agent": f"StaffManagementSystem/1.0{contact}"})
    with urllib.request.urlopen(request, timeout=8) as answer:
        return json.load(answer)["properties"]["timeseries"]


def series(lat, lon):
    """The forecast by the hour. An old one is better than none for a few hours."""
    key = f"weather:{lat:.2f}:{lon:.2f}"
    now, kept = datetime.now().timestamp(), cache.get(key)
    if kept and now - kept["at"] < FRESH:
        return kept["rows"]
    if cache.add(f"{key}:asking", 1, REST):  # one at a time, and after a failure a rest
        try:
            rows = ask(lat, lon)
            cache.set(key, {"at": now, "rows": rows}, KEEP)
            cache.delete(f"{key}:asking")
            return rows
        except Exception as e:
            log.warning("No weather: %s", type(e).__name__)
    return kept["rows"] if kept else None


def _symbol(row):
    data = row["data"]
    for span in ("next_1_hours", "next_6_hours", "next_12_hours"):
        if span in data:
            return data[span]["summary"]["symbol_code"]
    return ""


def at(lat, lon, zone, now):
    rows = series(lat, lon)
    today = now.astimezone(zone).date()
    rise, down = (sky.sun(today, up, (round(lat, 2), round(lon, 2)), zone) for up in (True, False))
    sun = {"sunrise": rise and rise.strftime("%H:%M"), "sunset": down and down.strftime("%H:%M")}
    if not rows:
        return {"ready": False, **sun}
    hours = [{"at": datetime.fromisoformat(r["time"]).astimezone(zone), "row": r} for r in rows]
    past = [h for h in hours if h["at"] <= now]
    hours = hours[max(0, len(past) - 1):]
    air = lambda h: h["row"]["data"]["instant"]["details"]
    here, day = air(hours[0]), [h for h in hours if h["at"] < now + timedelta(hours=24)]
    temps = [air(h)["air_temperature"] for h in day]
    days = []
    for n in range(1, 5):
        of = [h for h in hours if h["at"].date() == today + timedelta(days=n)]
        if len(of) > 1:
            noon = min(of, key=lambda h: abs(h["at"].hour - 12))
            days.append({"date": today + timedelta(days=n), "high": round(max(air(h)["air_temperature"] for h in of)), "low": round(min(air(h)["air_temperature"] for h in of)), "symbol": _symbol(noon["row"]), "words": words(_symbol(noon["row"]))})
    return {
        "ready": True, "temperature": round(here["air_temperature"]), "high": round(max(temps)), "low": round(min(temps)), "humidity": round(here["relative_humidity"]), "wind": round(here["wind_speed"] * 3.6),
        "rain": round(sum(h["row"]["data"].get("next_1_hours", {}).get("details", {}).get("precipitation_amount", 0) for h in day), 1),
        "symbol": _symbol(hours[0]["row"]), "words": words(_symbol(hours[0]["row"])),
        "hours": [{"at": h["at"].strftime("%H:%M"), "temperature": round(air(h)["air_temperature"]), "symbol": _symbol(h["row"])} for h in hours[2:15:3]], "days": days, **sun,
        "source": "MET Norway",
    }
