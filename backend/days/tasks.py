from celery import shared_task


@shared_task
def remind():
    """Runs every minute (CELERY_BEAT_SCHEDULE). Sent reminders are recorded, so repeated runs are safe."""
    from core import rest

    from . import services

    if not rest.pausing("calendar"):
        services.remind()
        rest.done("calendar")
