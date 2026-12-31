from celery import shared_task


@shared_task
def ring():
    """Every 20 seconds, see CELERY_BEAT_SCHEDULE."""
    from . import services

    services.ring()
