from django import forms
from django.contrib import admin
from core.panel import companies, first_company, may_manage
from unfold.admin import ModelAdmin
from unfold.decorators import display
from unfold.widgets import UnfoldAdminSelectWidget

from . import bs, festivals, services
from .models import Entry, Moved


@admin.register(Entry)
class EntryAdmin(ModelAdmin):
    """Company events. Personal events are not listed."""

    list_display = ["title", "kind", "nepali", "date", "time", "yearly", "company", "created_by"]
    list_filter = ["kind", "yearly", "company"]
    search_fields = ["title"]
    date_hierarchy = "date"
    fields = ["company", "title", "kind", ("date", "days", "time"), "yearly", "remind", "notes"]

    def get_queryset(self, request):
        return super().get_queryset(request).filter(everyone=True).select_related("company", "created_by")

    def get_changeform_initial_data(self, request):
        company = first_company(request)
        return {"remind": [0, 1], "company": company and company.pk}

    def get_readonly_fields(self, request, obj=None):
        return ["company"] if obj else []

    def has_add_permission(self, request):
        return may_manage(request, request.user.company_id) and super().has_add_permission(request)

    @display(description="Nepali date", ordering="date")
    def nepali(self, entry):
        y, m, d = bs.to_bs(entry.date)
        return f"{d} {bs.MONTHS[m - 1]} {y}"

    def save_model(self, request, obj, form, change):
        if not change:
            obj.created_by, obj.everyone = request.user, True
        super().save_model(request, obj, form, change)
        if not change:
            from django.utils import timezone

            services.announce(obj, request.user, timezone.localdate())
        services.show(obj.company)

    def formfield_for_dbfield(self, db_field, request, **kwargs):
        field = super().formfield_for_dbfield(db_field, request, **kwargs)
        if db_field.name == "company":
            field.queryset = companies(request).order_by("name")
        if db_field.name == "remind":
            field.help_text = "Days before, in square brackets. [0, 1]: on the day and the day before."
        return field

    def delete_model(self, request, obj):
        company = obj.company
        super().delete_model(request, obj)
        services.show(company)


def names():
    """Festival choices by key."""
    return {f["key"]: f'{f["title"]} ({f["title_ne"]})' for f in festivals.of_year(max(festivals.LISTED))}


class MovedForm(forms.ModelForm):
    key = forms.ChoiceField(label="Festival", choices=lambda: sorted(names().items(), key=lambda n: n[1]), widget=UnfoldAdminSelectWidget)

    class Meta:
        model, fields = Moved, ["company", "key", "year", "date"]
        labels = {"year": "Nepali year"}
        help_texts = {"date": "The new day. Empty: not kept that year."}


@admin.register(Moved)
class MovedAdmin(ModelAdmin):
    form = MovedForm
    list_display = ["festival", "year", "date", "company"]
    list_filter = ["company", "year"]

    def get_changeform_initial_data(self, request):
        company = first_company(request)
        return {"company": company and company.pk, "year": max(festivals.LISTED)}

    @display(description="Festival", ordering="key")
    def festival(self, moved):
        return names().get(moved.key, moved.key)

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        services.show(obj.company)

    def delete_model(self, request, obj):
        super().delete_model(request, obj)
        services.show(obj.company)
