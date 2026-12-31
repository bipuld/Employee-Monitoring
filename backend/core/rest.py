"""Lets a cloud database sleep while nobody works (DATABASE_RESTS=1).

Free databases count the hours they are awake. The jobs in the background look
often, so they would keep it awake day and night. With this switched on they
pause once nobody has used the system for a few minutes, and go on when somebody
does, when the next alarm is due, or at the latest after LONGEST.

It is kept in memory, so it is only for one server process without Redis.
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
    """Whether this job can be left out now."""
    if not settings.DATABASE_RESTS:
        return False
    now = time.time()
    if now - _visit < BUSY:
        _next.pop(job, None)
        return False
    # All jobs wake together, so the database wakes once for all of them.
    return now < _next.get(job, 0)


def done(job, due=None):
    """The job has run. `due` is the time of its next known work."""
    slot = (time.time() // LONGEST + 1) * LONGEST
    _next[job] = min(slot, due.timestamp()) if due else slot


def database_known():
    """The hosting company asks every few seconds whether we live. The database is asked once."""
    return settings.DATABASE_RESTS and _answered


def database_answered():
    global _answered
    _answered = True
