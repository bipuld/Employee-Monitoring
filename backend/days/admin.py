from django.contrib import admin
from unfold.admin import ModelAdmin
from unfold.decorators import display

from . import bs, services
from .models import Entry, Moved


@admin.register(Entry)
class EntryAdmin(ModelAdmin):
    """Events for all staff. What someone keeps for themselves is not shown here."""

    list_display = ["title", "kind", "nepali", "date", "time", "yearly", "company", "created_by"]
    list_filter = ["kind", "yearly", "company"]
    search_fields = ["title"]
    date_hierarchy = "date"
    fields = ["title", "kind", ("date", "days", "time"), "yearly", "remind", "notes"]

    def get_queryset(self, request):
        return super().get_queryset(request).filter(everyone=True).select_related("company", "created_by")

    def get_changeform_initial_data(self, request):
        return {"remind": [0, 1]}

    def has_add_permission(self, request):
        return bool(request.user.company_id) and super().has_add_permission(request)

    @display(description="Nepali date", ordering="date")
    def nepali(self, entry):
        y, m, d = bs.to_bs(entry.date)
        return f"{d} {bs.MONTHS[m - 1]} {y}"

    def save_model(self, request, obj, form, change):
        if not change:
            obj.company, obj.created_by, obj.everyone = request.user.company, request.user, True
        super().save_model(request, obj, form, change)
        if not change:
            from django.utils import timezone

            services.announce(obj, request.user, timezone.localdate())
        services.show(obj.company)

    def formfield_for_dbfield(self, db_field, request, **kwargs):
        field = super().formfield_for_dbfield(db_field, request, **kwargs)
        if db_field.name == "remind":
            field.help_text = "Days before, in square brackets. [0, 1]: on the day and the day before."
        return field

    def delete_model(self, request, obj):
        company = obj.company
        super().delete_model(request, obj)
        services.show(company)


@admin.register(Moved)
class MovedAdmin(ModelAdmin):
    list_display = ["key", "year", "date", "company"]
    list_filter = ["company", "year"]
