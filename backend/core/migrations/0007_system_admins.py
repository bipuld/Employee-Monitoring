from django.db import migrations


def detach(apps, schema_editor):
    """Superusers used to become owners of the only company. They leave it if it has an owner of its own."""
    User = apps.get_model("core", "User")
    for admin in User.objects.filter(is_superuser=True, company__isnull=False):
        if User.objects.filter(company=admin.company_id, role="owner", is_active=True, is_superuser=False).exists():
            User.objects.filter(pk=admin.pk).update(company=None, role="staff")


class Migration(migrations.Migration):
    dependencies = [("core", "0006_remove_authenticator")]
    operations = [migrations.RunPython(detach, migrations.RunPython.noop)]
