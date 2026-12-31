"""Departments of a company.

A department is stored on people, invitations and tasks by its key. Every company starts with the six
standard ones and the owner changes the list. The IT manager department also carries rights, so it stays.
"""
import secrets

from django.core.cache import cache
from django.db import transaction
from rest_framework import serializers

from .cache import changed
from .models import STANDARD, Company, Department, Invitation, Role, User

MOST = 30


def listed(company_id):
    """[(key, name)] in their order. Read for every person on a page, so it is cached."""
    if not company_id:
        return [(r.value, r.label) for r in STANDARD]
    rows = cache.get(f"departments:{company_id}")
    if rows is None:
        rows = list(Department.objects.filter(company=company_id).values_list("key", "name"))
        cache.set(f"departments:{company_id}", rows, 60)
    return [tuple(r) for r in rows]


def forget(company_id):
    cache.delete(f"departments:{company_id}")
    transaction.on_commit(lambda: cache.delete(f"departments:{company_id}"), robust=True)


def label(company_id, key):
    if not key:
        return ""
    return Role.OWNER.label if key == Role.OWNER else dict(listed(company_id)).get(key) or dict(Role.choices).get(key, key)


def known(company_id, key, owner=False):
    return (owner and key == Role.OWNER) or key in dict(listed(company_id))


def choices(company=None, owner=False):
    """Choices for the forms of the admin site: of one company, or of all with the company named."""
    if company:
        rows = listed(company.pk)
    else:
        rows = [(r.value, r.label) for r in STANDARD]
        own = Department.objects.exclude(key__in=[r.value for r in STANDARD]).select_related("company").order_by("company__name", "position", "pk")
        rows += [(d.key, f"{d.name} ({d.company.name})") for d in own]
    return [(Role.OWNER.value, Role.OWNER.label), *rows] if owner else rows


class DepartmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Department
        fields = ["name", "about"]
        validators = []

    def validate_name(self, name):
        name = " ".join(name.split())
        if len(name) < 2:
            raise serializers.ValidationError("At least two letters.")
        rows = Department.objects.filter(company=self.context["company"], name__iexact=name)
        if name.lower() in ("owner", Role.OWNER.label.lower()) or rows.exclude(pk=self.instance and self.instance.pk).exists():
            raise serializers.ValidationError("There is a department with this name already.")
        return name


def tell(company):
    """Every open portal and app of the company loads the departments again."""
    from .views import company_changed

    forget(company.pk)
    changed(company.pk)
    transaction.on_commit(lambda: company_changed(company), robust=True)


@transaction.atomic
def add(company, data):
    Company.objects.select_for_update().get(pk=company.pk)  # one change of the list at a time
    check = DepartmentSerializer(data=data, context={"company": company})
    check.is_valid(raise_exception=True)
    rows = Department.objects.filter(company=company)
    if rows.count() >= MOST:
        raise serializers.ValidationError({"name": [f"At most {MOST} departments."]})
    last = rows.order_by("-position").values_list("position", flat=True).first() or 0
    row = check.save(company=company, key=f"d_{secrets.token_hex(4)}", position=last + 1)
    tell(company)
    return row


@transaction.atomic
def edit(company, key, data):
    Company.objects.select_for_update().get(pk=company.pk)
    row = Department.objects.get(company=company, key=key)
    if row.fixed:
        raise serializers.ValidationError({"detail": "This department has special rights and stays as it is."})
    check = DepartmentSerializer(row, data=data, partial=True, context={"company": company})
    check.is_valid(raise_exception=True)
    row = check.save()
    tell(company)
    return row


@transaction.atomic
def remove(company, key, move_to):
    """Remove a department. Its people, tasks and waiting invitations go to another one."""
    from work.models import Task

    from .people import show

    Company.objects.select_for_update().get(pk=company.pk)
    row = Department.objects.get(company=company, key=key)
    if row.fixed:
        raise serializers.ValidationError({"detail": "This department has special rights and stays as it is."})
    # Never to the IT managers: everyone who is moved there would get their rights.
    others = [d for d in Department.objects.filter(company=company).exclude(pk=row.pk) if not d.fixed]
    if not others:
        raise serializers.ValidationError({"detail": "This is the last department for staff. Add another one first."})
    if move_to not in {d.key for d in others}:
        raise serializers.ValidationError({"move_to": ["Choose where its people and tasks go."]})
    people = list(User.objects.filter(company=company, role=key))
    User.objects.filter(pk__in=[p.pk for p in people]).update(role=move_to)
    Task.objects.filter(company=company, desk=key).update(desk=move_to)
    Invitation.objects.filter(company=company, role=key, accepted_at=None).update(role=move_to)
    row.delete()
    tell(company)
    for person in people:
        person.role = move_to
        transaction.on_commit(lambda p=person: show(p), robust=True)
