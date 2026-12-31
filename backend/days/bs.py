"""Bikram Sambat (Nepali calendar) conversion.

The length of each month is set by the calendar committee, not by a formula, so it comes from a table: one digit
a month, the days above 29. Two open calendar libraries agree on it. Years after SETTLED may still be corrected.
"""
from bisect import bisect_right
from datetime import date, timedelta
from itertools import accumulate

FIRST, START, SETTLED = 2000, date(1943, 4, 14), 2083
_ROWS = (
    "132321110102 223222101011 223321101011 232321110012 132321110102 "
    "223222101011 223321101011 232321110012 222322011002 223222101011 "
    "223321101011 232321110012 222322011011 223222101011 223321101011 "
    "232321110012 222322011011 223222101011 232321101011 232321110102 "
    "222322101011 223222101011 232321110011 232321110102 222322101011 "
    "223222101011 232321110012 132321110102 223222101011 223231101011 "
    "232321110012 132321110102 223222101011 223321101011 232321110012 "
    "132322011002 223222101011 223321101011 232321110012 222322011011 "
    "223222101011 223321101011 232321110012 222322011011 223222101011 "
    "232321101011 232321110012 222322101011 223222101011 232321110011 "
    "232321110102 222322101011 223222101011 232321110011 232321110102 "
    "223222101011 223231101011 232321110012 132321110102 223222101011 "
    "223321101011 232321110012 132322010102 223222101011 223321101011 "
    "232321110012 222322011002 223222101011 223321101011 232321110012 "
    "222322011011 223222101011 232321101011 232321110012 222322101011 "
    "223222101011 232321110011 232321110102 222322101011 223222101011 "
    "232321110011 232321110102 223222101011 223222101011 223221110111 "
    "232312110111 132321110111 223222101111 123312110111 132321110111 "
    "132321110111 "
).split()
LENGTHS = [[29 + int(d) for d in row] for row in _ROWS]
LAST = FIRST + len(LENGTHS) - 1
_YEARS = [0, *accumulate(sum(y) for y in LENGTHS)]  # days before each year
MONTHS = ["Baisakh", "Jestha", "Asar", "Shrawan", "Bhadra", "Ashwin", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"]
MONTHS_NE = ["बैशाख", "जेठ", "असार", "साउन", "भदौ", "असोज", "कात्तिक", "मंसिर", "पुस", "माघ", "फागुन", "चैत"]
DAYS_NE = ["सोमबार", "मंगलबार", "बुधबार", "बिहीबार", "शुक्रबार", "शनिबार", "आइतबार"]  # as date.weekday()
_DIGITS = str.maketrans("0123456789", "०१२३४५६७८९")


class OutOfRange(ValueError):
    pass


def digits(n):
    return str(n).translate(_DIGITS)


def month_length(year, month):
    if not FIRST <= year <= LAST or not 1 <= month <= 12:
        raise OutOfRange("The calendar has no such month.")
    return LENGTHS[year - FIRST][month - 1]


def to_ad(year, month, day):
    if not 1 <= day <= month_length(year, month):
        raise OutOfRange("This month has no such day.")
    return START + timedelta(days=_YEARS[year - FIRST] + sum(LENGTHS[year - FIRST][: month - 1]) + day - 1)


def to_bs(day):
    n = (day - START).days
    if not 0 <= n < _YEARS[-1]:
        raise OutOfRange("The calendar does not reach this date.")
    at = bisect_right(_YEARS, n) - 1
    n -= _YEARS[at]
    for month, length in enumerate(LENGTHS[at], 1):
        if n < length:
            return FIRST + at, month, n + 1
        n -= length
