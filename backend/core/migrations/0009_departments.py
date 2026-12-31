import django.db.models.deletion
import django.db.models.functions.text
from django.db import migrations, models

STANDARD = [
    ("it_manager", "IT manager", "Computers, printers, accounts and anything technical."),
    ("reservation", "Ticket reservation", "Tickets: booking, changing, cancelling."),
    ("call", "Call", "Phone calls to and from customers."),
    ("messenger", "Messenger", "Answers in chats and on social media."),
    ("video", "Video", "Video calls, recordings and clips."),
    ("staff", "Staff", "Everything else in the office."),
]


def fill(apps, schema_editor):
    """Every company keeps the departments it had."""
    Department = apps.get_model("core", "Department")
    for company in apps.get_model("core", "Company").objects.all():
        Department.objects.bulk_create(Department(company=company, key=key, name=name, about=about, position=n) for n, (key, name, about) in enumerate(STANDARD))


class Migration(migrations.Migration):
    dependencies = [("core", "0008_task_notices")]

    operations = [
        migrations.CreateModel(
            name="Department",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("key", models.CharField(editable=False, max_length=12)),
                ("name", models.CharField(max_length=40)),
                ("about", models.CharField(blank=True, max_length=120)),
                ("position", models.PositiveSmallIntegerField(default=0)),
                ("company", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="departments", to="core.company")),
            ],
            options={"ordering": ["position", "id"]},
        ),
        migrations.AddConstraint("department", models.UniqueConstraint(fields=("company", "key"), name="one_department_key")),
        migrations.AddConstraint("department", models.UniqueConstraint(models.F("company"), django.db.models.functions.text.Lower("name"), name="one_department_name")),
        migrations.RunPython(fill, migrations.RunPython.noop),
        migrations.AlterField("user", "role", models.CharField(default="staff", max_length=12)),
        migrations.AlterField("invitation", "role", models.CharField(default="staff", max_length=12)),
    ]
