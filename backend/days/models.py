"""The calendar of a company. Festivals are not stored: they come from days/festivals.py."""
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from core.models import Company, User


class Entry(models.Model):
    class Kind(models.TextChoices):
        OFFICE = "office", "Office event"
        MEETING = "meeting", "Meeting"
        TRIP = "trip", "Trip or group"
        BIRTHDAY = "birthday", "Birthday"
        HOLIDAY = "holiday", "Office closed"
        OTHER = "other", "Something else"

    class Yearly(models.TextChoices):
        NO = "", "Only once"
        BS = "bs", "Every year, Nepali date"
        AD = "ad", "Every year, English date"

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="entries")
    created_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name="entries")
    title = models.CharField(max_length=120)
    notes = models.TextField(max_length=2000, blank=True)
    kind = models.CharField(max_length=8, choices=Kind, default=Kind.OFFICE)
    date = models.DateField()
    days = models.PositiveSmallIntegerField(default=1, validators=[MinValueValidator(1), MaxValueValidator(60)])
    time = models.TimeField(null=True, blank=True)
    yearly = models.CharField(max_length=2, choices=Yearly, default=Yearly.NO, blank=True)
    everyone = models.BooleanField("for all staff", default=False, help_text="Otherwise only its maker sees it.")
    remind = models.JSONField(default=list, blank=True)  # days before, 0 is the morning of the day
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["date", "time", "id"]
        verbose_name, verbose_name_plural = "calendar event", "calendar events"

    def __str__(self):
        return self.title


class Moved(models.Model):
    """A festival that this company keeps on another day in one Nepali year, or not at all."""

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="moved_festivals")
    key = models.CharField(max_length=30)
    year = models.PositiveSmallIntegerField()
    date = models.DateField(null=True, blank=True)

    class Meta:
        verbose_name = "moved festival"
        constraints = [models.UniqueConstraint(fields=["company", "key", "year"], name="one_move_a_year")]


class Told(models.Model):
    """What has been announced already, so nobody hears it twice."""

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name="+")
    key = models.CharField(max_length=80)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["company", "key"], name="told_once")]
