"""Festivals and public holidays of Nepal, plus international days.

Three kinds of rules: a fixed day of a Nepali month, a fixed day of an English month, and a day of the moon.
The government publishes its list for one year at a time. For a year in LISTED the dates here were compared with
it (days/tests.py); for every other year they are calculated and shown as expected.
"""
import hashlib
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

from django.core.cache import cache

from . import bs, sky

VERSION = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()[:12]  # new rules, new cache entries
LISTED = {2083}  # Nepal Gazette, part 5, volume 75, number 67, 18 Falgun 2082
ALL, SOME = "all", "some"  # who has the day off

# key, English, Nepali, (month, day), off, who
SOLAR = [
    ("new-year", "Nepali New Year", "नयाँ वर्ष", (1, 1), ALL, ""),
    ("loktantra", "Loktantra Diwas (Democracy Day)", "लोकतन्त्र दिवस", (1, 11), "", ""),
    ("republic", "Republic Day", "गणतन्त्र दिवस", (2, 15), ALL, ""),
    ("paddy", "National Paddy Day (Dahi Chiura)", "राष्ट्रिय धान दिवस (दही चिउरा खाने दिन)", (3, 15), "", ""),
    ("bhanu", "Bhanu Jayanti", "भानु जयन्ती", (3, 29), "", ""),
    ("saune", "Saune Sankranti", "साउने संक्रान्ति", (4, 1), "", ""),
    ("civil-service", "Civil Service Day", "निजामती सेवा दिवस", (5, 22), "", ""),
    ("children", "National Children's Day", "राष्ट्रिय बाल दिवस", (5, 29), "", ""),
    ("constitution", "Constitution Day", "संविधान दिवस", (6, 3), ALL, ""),
    ("falgunanda", "Falgunanda Jayanti", "फाल्गुनन्द जयन्ती", (7, 25), SOME, "Followers of the Kirat religion"),
    ("tamu-lhosar", "Tamu Lhosar", "तमु ल्होसार", (9, 15), ALL, ""),
    ("prithvi", "Prithvi Jayanti (National Unity Day)", "पृथ्वी जयन्ती (राष्ट्रिय एकता दिवस)", (9, 27), ALL, ""),
    ("maghe", "Maghe Sankranti (Maghi)", "माघे संक्रान्ति (माघी)", (10, 1), ALL, ""),
    ("martyrs", "Martyrs' Day", "सहिद दिवस", (10, 16), ALL, ""),
    ("democracy", "National Democracy Day", "राष्ट्रिय प्रजातन्त्र दिवस", (11, 7), ALL, ""),
]
# International days.
WORLD = [
    ("english-new-year", "English New Year", "अंग्रेजी नयाँ वर्ष", (1, 1), "", ""),
    ("valentine", "Valentine's Day", "प्रणय दिवस", (2, 14), "", ""),
    ("women", "International Women's Day", "अन्तर्राष्ट्रिय महिला दिवस", (3, 8), ALL, ""),
    ("labour", "International Workers' Day", "विश्व मजदुर दिवस", (5, 1), ALL, ""),
    ("everest", "International Everest Day", "अन्तर्राष्ट्रिय सगरमाथा दिवस", (5, 29), "", ""),
    ("environment", "World Environment Day", "विश्व वातावरण दिवस", (6, 5), "", ""),
    ("tourism", "World Tourism Day", "विश्व पर्यटन दिवस", (9, 27), "", ""),
    ("disability", "Day of Persons with Disabilities", "अन्तर्राष्ट्रिय अपाङ्गता दिवस", (12, 3), SOME, "Employees with disabilities"),
    ("christmas", "Christmas Day", "क्रिसमस डे", (12, 25), ALL, ""),
]
ONLY_NEPAL_OFF = {"women", "labour", "christmas", "disability"}  # days off in Nepal; other countries decide for themselves
# key, English, Nepali, (month as in sky.moons, tithi, moment), off, who
VALLEY = "Kathmandu Valley"
MOON = [
    ("chaite-dashain", "Chaite Dashain", "चैते दशैं", (11, 8, "rise"), "", ""),
    ("ram-navami", "Ram Navami", "राम नवमी", (11, 9, "noon"), "", ""),
    ("mothers", "Mata Tirtha Aunsi (Mother's Day)", "मातातीर्थ औंसी (आमाको मुख हेर्ने दिन)", (11, 30, "rise"), "", ""),
    ("akshaya", "Akshaya Tritiya", "अक्षय तृतीया", (0, 3, "rise"), "", ""),
    ("buddha", "Buddha Jayanti (Baisakh Purnima, Ubhauli)", "बुद्ध जयन्ती (वैशाख पूर्णिमा, उभौली)", (0, 15, "rise"), ALL, ""),
    ("sithi", "Sithi Nakha", "सिठी नखः", (1, 6, "rise"), "", ""),
    ("guru", "Guru Purnima", "गुरु पूर्णिमा", (2, 15, "rise"), "", ""),
    ("gathemangal", "Gathemangal", "गठेमंगल", (2, 29, "rise"), "", ""),
    ("nag", "Nag Panchami", "नाग पञ्चमी", (3, 5, "rise"), "", ""),
    ("janai", "Raksha Bandhan (Janai Purnima)", "रक्षाबन्धन (जनै पूर्णिमा)", (3, 15, "rise"), ALL, ""),
    ("gai", "Gai Jatra", "गाईजात्रा", (3, 16, "rise"), SOME, VALLEY + " and the Newar community"),
    ("krishna", "Shree Krishna Janmashtami", "श्रीकृष्ण जन्माष्टमी", (3, 23, "midnight"), ALL, ""),
    ("fathers", "Kushe Aunsi (Father's Day)", "कुशे औंसी (बुबाको मुख हेर्ने दिन)", (3, 30, "rise"), "", ""),
    ("teej", "Haritalika Teej", "हरितालिका तीज", (4, 3, "rise"), SOME, "Women employees"),
    ("rishi", "Rishi Panchami", "ऋषि पञ्चमी", (4, 5, "rise"), "", ""),
    ("indra", "Indra Jatra", "इन्द्रजात्रा", (4, 14, "rise"), SOME, VALLEY),
    ("jitiya", "Jitiya", "जितिया पर्व", (4, 23, "rise"), SOME, "Women employees who keep Jitiya"),
    ("ghatasthapana", "Ghatasthapana (Dashain begins)", "घटस्थापना", (5, 1, "rise"), ALL, ""),
    ("fulpati", "Fulpati", "फूलपाती", (5, 7, "rise"), ALL, ""),
    ("ashtami", "Maha Ashtami", "महाअष्टमी", (5, 8, "rise"), ALL, ""),
    ("navami", "Maha Navami", "महानवमी", (5, 9, "rise"), ALL, ""),
    ("dashami", "Vijaya Dashami (Dashain Tika)", "विजया दशमी (दशैंको टीका)", (5, 10, "rise"), ALL, ""),
    ("kojagrat", "Kojagrat Purnima", "कोजाग्रत पूर्णिमा", (5, 15, "set"), "", ""),
    ("kag", "Kag Tihar", "काग तिहार", (5, 28, "rise"), "", ""),
    ("kukur", "Kukur Tihar", "कुकुर तिहार", (5, 29, "rise"), "", ""),
    ("laxmi", "Laxmi Puja", "लक्ष्मी पूजा", (5, 30, "set"), ALL, ""),
    ("gobardhan", "Gobardhan Puja (Mha Puja)", "गोवर्धन पूजा (म्ह पूजा)", (6, 1, "rise"), ALL, ""),
    ("bhai", "Bhai Tika", "भाइटीका", (6, 2, "rise"), ALL, ""),
    ("chhath", "Chhath", "छठ पर्व", (6, 6, "set"), ALL, ""),
    ("haribodhini", "Haribodhini Ekadashi", "हरिबोधिनी एकादशी", (6, 11, "rise"), "", ""),
    ("nanak", "Guru Nanak Jayanti", "गुरु नानक जयन्ती", (6, 15, "rise"), SOME, "Sikhs"),
    ("bala", "Bala Chaturdashi", "बाला चतुर्दशी", (6, 29, "rise"), "", ""),
    ("vivah", "Vivah Panchami", "विवाह पञ्चमी", (7, 5, "rise"), "", ""),
    ("yomari", "Yomari Punhi (Dhanya Purnima, Udhauli)", "योमरी पुन्हि (धान्य पूर्णिमा, उधौली)", (7, 15, "rise"), ALL, ""),
    ("sonam", "Sonam Lhosar", "सोनाम ल्होसार", (9, 1, "rise"), ALL, ""),
    ("saraswati", "Saraswati Puja (Basanta Panchami)", "सरस्वती पूजा (वसन्त पञ्चमी)", (9, 5, "rise"), SOME, "Schools and colleges"),
    ("shivaratri", "Maha Shivaratri", "महाशिवरात्रि", (9, 29, "midnight"), ALL, ""),
    ("gyalpo", "Gyalpo Lhosar", "ग्याल्पो ल्होसार", (10, 1, "rise"), ALL, ""),
    ("holi-terai", "Fagu Purnima (Holi) in the Terai", "फागु पूर्णिमा (तराई)", (10, 15, "rise"), ALL, "The 21 Terai districts"),
    ("ghode", "Ghode Jatra", "घोडेजात्रा", (10, 30, "set"), SOME, VALLEY),
]
# Dates where the official calendar differs from the calculation.
SET = {2083: {"fulpati": date(2026, 10, 17)}}


def _row(key, title, title_ne, day, off, who, year, sure=False):
    return {"key": key, "title": title, "title_ne": title_ne, "date": day, "off": off, "who": who, "expected": not sure and year not in LISTED}


@lru_cache(16)
def of_year(year):
    """All festivals of a Nepali year. Cached, because the astronomy takes a while on a small server."""
    key = f"festivals:{VERSION}:{year}"
    found = cache.get(key)
    if found is None:
        found = _calculate(year)
        cache.set(key, found, 30 * 24 * 3600)
    return found


def _calculate(year):
    first, last = bs.to_ad(year, 1, 1), bs.to_ad(year, 12, bs.month_length(year, 12))
    settled = year <= bs.SETTLED + 1
    out = [_row(k, en, ne, bs.to_ad(year, *at), off, who, year, settled) for k, en, ne, at, off, who in SOLAR]
    for ad in (first.year, last.year):
        out += [_row(k, en, ne, day, off, who, year, True) for k, en, ne, at, off, who in WORLD if first <= (day := date(ad, *at)) <= last]
    fixed, seen = SET.get(year, {}), {}
    for ad in (first.year - 1, first.year, last.year):
        for start, end, month in sky.moons(ad):
            if end.date() < first or start.date() > last:
                continue
            for k, en, ne, (m, n, when), off, who in MOON:
                if m == month and k not in seen:
                    day = sky.festival_day(start, end, n, when)
                    if first <= day <= last:
                        seen[k] = _row(k, en, ne, fixed.get(k, day), off, who, year)
    if holi := seen.get("holi-terai"):
        seen["holi"] = {**holi, "key": "holi", "title": "Fagu Purnima (Holi) in the hills", "title_ne": "फागु पूर्णिमा (पहाड)", "date": holi["date"] - timedelta(days=1), "who": "The 56 hill and mountain districts"}
    # Dashain and Tihar span several days.
    if tika := seen.get("dashami"):
        for n, en, ne in ((1, "Dashain, Ekadashi", "दशैं, एकादशी"), (2, "Dashain, Dwadashi", "दशैं, द्वादशी")):
            seen[f"dashain-{n}"] = {**tika, "key": f"dashain-{n}", "title": en, "title_ne": ne, "date": tika["date"] + timedelta(days=n)}
        if start := seen.get("fulpati"):
            taken = {f["date"] for f in seen.values()}
            for n in range(1, (tika["date"] - start["date"]).days):
                if (day := start["date"] + timedelta(days=n)) not in taken:
                    seen[f"dashain-off-{n}"] = {**tika, "key": f"dashain-off-{n}", "title": "Dashain holiday", "title_ne": "दशैं बिदा", "date": day}
    if tika := seen.get("bhai"):
        seen["tihar-end"] = {**tika, "key": "tihar-end", "title": "Tihar, the day after Bhai Tika", "title_ne": "तिहार, भाइटीकाको भोलिपल्ट", "date": tika["date"] + timedelta(days=1)}
        # A skipped or repeated tithi can leave a gap between Laxmi Puja and Bhai Tika, so days off are filled in.
        if (laxmi := seen.get("laxmi")) and seen.get("gobardhan"):
            between = laxmi["date"] + timedelta(days=1)
            if between < seen["gobardhan"]["date"]:
                seen["gai-tihar"] = {**laxmi, "key": "gai-tihar", "title": "Tihar, Gai Puja", "title_ne": "तिहार, गाई पूजा", "date": between}
    out += seen.values()
    for month, day in sky.crescents(first, last):
        for m, add, k, en, ne in ((10, 0, "eid-fitr", "Eid ul-Fitr", "ईद उल फित्र"), (12, 9, "eid-adha", "Eid ul-Adha (Bakar Eid)", "ईद उल अजहा (बकर ईद)")):
            if m == month and first <= day + timedelta(days=add) <= last:
                out.append({**_row(k, en, ne, day + timedelta(days=add), ALL, "", year), "expected": True, "who": "The sighting of the moon decides"})
    return sorted(out, key=lambda f: (f["date"], f["off"] != ALL, f["key"]))


def between(first, last, nepal=True):
    """Festivals between two Gregorian dates."""
    out = []
    for year in range(bs.to_bs(first)[0], bs.to_bs(last)[0] + 1):
        for f in of_year(year):
            if first <= f["date"] <= last:
                if nepal:
                    out.append({**f, "year": year})
                elif any(f["key"] == w[0] for w in WORLD):
                    out.append({**f, "year": year, "off": "" if f["key"] in ONLY_NEPAL_OFF else f["off"], "who": ""})
    return out
