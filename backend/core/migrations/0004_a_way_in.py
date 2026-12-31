from django.db import migrations
from django.db.models import Q


def forwards(apps, schema_editor):
    """Owners and administrators from before usernames, who have no email either, keep their phone number as the username."""
    User = apps.get_model("core", "User")
    for user in User.objects.filter(Q(role="owner") | Q(is_staff=True), username=None, email=None).exclude(phone=None):
        user.username = user.phone.lstrip("+")
        user.save(update_fields=["username"])


class Migration(migrations.Migration):
    dependencies = [("core", "0003_profile_username")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
