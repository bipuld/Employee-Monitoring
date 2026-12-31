from django.db import migrations


def confirm(apps, schema_editor):
    """createsuperuser needs access to the server, so these addresses count as confirmed."""
    apps.get_model("core", "User").objects.filter(is_superuser=True, email__isnull=False).exclude(email="").update(email_verified=True)


class Migration(migrations.Migration):
    dependencies = [("core", "0004_a_way_in")]
    operations = [migrations.RunPython(confirm, migrations.RunPython.noop)]
