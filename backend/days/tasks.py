from celery import shared_task


@shared_task
def remind():
    """Every minute, see CELERY_BEAT_SCHEDULE. What was told is written down, so it may run as often as it likes."""
    from core import rest

    from . import services

    if not rest.pausing("calendar"):
        services.remind()
        rest.done("calendar")
