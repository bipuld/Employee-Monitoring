from celery import shared_task


@shared_task
def ring():
    """Runs every 20 seconds (CELERY_BEAT_SCHEDULE)."""
    from core import rest

    from . import services

    if not rest.pausing("alarms"):
        services.ring()
        rest.done("alarms", services.next_ring())
