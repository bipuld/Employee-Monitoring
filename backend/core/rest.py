"""Lets a cloud database go idle when the system is not in use (DATABASE_RESTS=1).

Free database plans are billed by active hours, and the periodic jobs would keep
the database active around the clock. When enabled, the jobs pause a few minutes
after the last request and resume on the next request, when the next alarm is
due, or after LONGEST at the latest.

State is kept in memory, so this only works with a single process.
"""
import time

from django.conf import settings

BUSY = 180  # seconds after the last visit in which everything runs as usual
LONGEST = 1500  # shorter than the 30 minutes in which a calendar event is announced

_visit = time.time()
_next = {}
_answered = False


def visit():
    global _visit
    _visit = time.time()


def pausing(job):
    """Whether the job can be skipped for now."""
    if not settings.DATABASE_RESTS:
        return False
    now = time.time()
    if now - _visit < BUSY:
        _next.pop(job, None)
        return False
    # Jobs share the same time slots, so the database wakes only once for all of them.
    return now < _next.get(job, 0)


def done(job, due=None):
    """Record a run. `due` is the time of the next known work."""
    slot = (time.time() // LONGEST + 1) * LONGEST
    _next[job] = min(slot, due.timestamp()) if due else slot


def database_known():
    """Health checks run every few seconds, so only the first one queries the database."""
    return settings.DATABASE_RESTS and _answered


def database_answered():
    global _answered
    _answered = True
