"""Redis cache that survives an outage, and helpers for caching per company."""
import json
import logging
import time

from django.core.cache import cache
from django.core.cache.backends.locmem import LocMemCache
from django.core.cache.backends.redis import RedisCache
from django.db import transaction
from redis.exceptions import RedisError
from rest_framework.renderers import JSONRenderer

log = logging.getLogger(__name__)
RETRY_AFTER = 10  # seconds without Redis after an error


class SafeRedisCache(RedisCache):
    """Falls back to process memory while Redis is down, so sign-in and rate limits keep working."""

    def __init__(self, server, params):
        super().__init__(server, params)
        self._local = LocMemCache("redis-fallback", {})


_down_until = 0


def _guarded(name):
    def call(self, *args, **kwargs):
        global _down_until
        if time.monotonic() >= _down_until:
            try:
                return getattr(RedisCache, name)(self, *args, **kwargs)
            except RedisError as e:
                _down_until = time.monotonic() + RETRY_AFTER
                log.error("Redis is not reachable, using local memory: %s", type(e).__name__)
        return getattr(self._local, name)(*args, **kwargs)

    call.__name__ = name
    return call


# The other methods of Django's cache API are built on these.
for _name in ("get", "set", "add", "touch", "delete", "incr", "has_key", "get_many", "set_many", "delete_many", "clear"):
    setattr(SafeRedisCache, _name, _guarded(_name))


def changed(company_id):
    """Drop the cached figures of a company once the current transaction is saved."""
    transaction.on_commit(lambda: cache.set(f"changed:{company_id}", time.time_ns(), 24 * 3600), robust=True)


def remembered(name, user, seconds, make):
    """Cache the JSON-ready result of `make` for a user until it expires or changed() is called."""
    # The version is read first, so data loaded before a change is never stored as the newer one.
    key = f"{name}:{user.pk}:{cache.get(f'changed:{user.company_id}', 0)}"
    text = cache.get(key)
    if text is None:
        text = JSONRenderer().render(make())
        cache.set(key, text, seconds)
    return json.loads(text)
