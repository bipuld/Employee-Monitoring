"""Runs slow work (email, push, webhooks) in the background through Celery.

Two modes, using the same tasks:

- In-process: the web process runs its own worker threads (default).
  No extra services needed, good for development and single-process hosting.
  With REDIS_URL the queue is kept in Redis and survives a restart of the server.
  Without it, queued jobs are lost when the process stops.
- Worker: with REDIS_URL and WORKER_INSIDE=0, run `celery -A config worker -B` separately.
"""
import logging
import threading

from celery import current_app
from django.conf import settings
from kombu.exceptions import OperationalError

log = logging.getLogger(__name__)
_lock = threading.Lock()
_inside = None


def start():
    """Start the in-process worker and scheduler once."""
    global _inside
    if not settings.CELERY_INSIDE:
        return
    with _lock:
        if _inside is not None and _inside.is_alive():
            return
        from celery.beat import EmbeddedService, Scheduler

        current_app.loader.import_default_modules()
        worker = current_app.WorkController(
            hostname="inside@sms", pool="threads", concurrency=settings.WORKER_THREADS, loglevel="WARNING", quiet=True,
            without_heartbeat=True, without_mingle=True, without_gossip=True, optimization="fair",
        )
        _inside = threading.Thread(target=worker.start, name="celery", daemon=True)
        _inside.start()
        clock = EmbeddedService(current_app, thread=True, scheduler_cls=Scheduler)
        clock.daemon = True
        clock.start()


def state():
    if not settings.CELERY_INSIDE:
        return "worker"
    return "inside" if _inside is not None and _inside.is_alive() else "stopped"


def run(task, *args, **options):
    """Queue a job without blocking. Falls back to a thread if the broker is unreachable."""
    start()
    try:
        # Arguments may contain codes and links, so hide them from task monitoring.
        task.apply_async(args, argsrepr="(hidden)", kwargsrepr="{}", **options)
    except (OperationalError, OSError) as e:
        log.error("The task queue is not reachable: %s", type(e).__name__)
        threading.Thread(target=task.apply, args=(args,), daemon=True).start()
