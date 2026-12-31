import random
from datetime import datetime, time, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from core.models import Company, Message, Notification, Room, User
from core.regions import zone
from days.models import Entry
from work import services
from work.models import Comment, Event, Step, Task

PASSWORD = "karya-demo-1"
R = User.Role
PEOPLE = [
    ("Demo Owner", R.OWNER), ("Nabin Karki", R.IT_MANAGER), ("Sunita Rai", R.RESERVATION), ("Bikash Lama", R.RESERVATION),
    ("Rojina Shah", R.CALL), ("Milan Gurung", R.MESSENGER), ("Asmita Thapa", R.VIDEO), ("Suraj Oli", R.STAFF),
]
PAST = [
    ("Reissue two tickets after a date change", "reservation"), ("Call back yesterday's missed callers", "call"), ("Answer page messages from the night", "messenger"),
    ("Cut the Pokhara reel to 30 seconds", "video"), ("Update the office computers", "it_manager"), ("Send invoices to regular customers", "staff"),
]


class Command(BaseCommand):
    help = "Create an invented example company with a week of work (development only)."

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("The demo password is public, so seed only runs with DEBUG=1.")
        if User.objects.filter(phone="9800000000").exists():
            self.stdout.write("Demo data is already there.")
            return
        rng = random.Random(5)
        company = Company.objects.create(name="Example Travels", phone="014000000", country="NP", email_domain="example.com", city="Bharatpur", latitude=27.68, longitude=84.43)
        owner, it, res, res2, call, chat, video, staff = (
            User.objects.create_user(f"980000000{i}", PASSWORD, name=n, role=r, company=company, email=f"{n.split()[0].lower()}@example.com", username="owner" if r == R.OWNER else None) for i, (n, r) in enumerate(PEOPLE)
        )
        desk = {"it_manager": it, "reservation": res, "call": call, "messenger": chat, "video": video, "staff": staff}
        now, today = timezone.now(), datetime.now(zone(company)).date()
        at = lambda day, hour, minute=0: datetime.combine(today + timedelta(days=day), time(hour, minute), zone(company))

        def task(title, by, who=None, desk="", due=None, steps=(), status="todo", **extra):
            t = Task(company=company, title=title, created_by=by, assignee=who, desk=desk, due_at=due, status=status, **extra)
            services.set_alarm(t)
            t.late_told = True
            t.save()
            Step.objects.bulk_create(Step(task=t, text=s, done=d) for s, d in steps)
            Event.objects.create(task=t, actor=by, what="created")
            return t

        Entry.objects.create(company=company, created_by=owner, title="Staff meeting", kind="meeting", date=today + timedelta(days=1), time=time(10), everyone=True, remind=[0])
        Entry.objects.create(company=company, created_by=owner, title="Pokhara group, 3 days", kind="trip", date=today + timedelta(days=5), days=3, everyone=True, remind=[0, 1])
        for back in range(6, 0, -1):
            for title, where in rng.sample(PAST, rng.randrange(3, 6)):
                t = task(title, owner, desk[where], where, at(-back, 11), status="done", done_by=desk[where])
                Task.objects.filter(pk=t.pk).update(created_at=at(-back, 9), done_at=at(-back, rng.randrange(12, 17)))
        t = task("Hold 12 seats for the Lumbini group", owner, res, "reservation", at(0, 23, 30), [("Ask the airline for group fare", True), ("Send names and passports", False), ("Confirm the deposit", False)], "doing", priority=3, alarm_before=60)
        Comment.objects.create(task=t, author=res, text="The airline answered. Fare is valid until tonight.")
        task("Reception printer does not print tickets", res2, None, "it_manager", at(0, 23), priority=2)
        task("New password for the booking system", call, None, "it_manager")
        task("Call customers whose visa is ready", owner, call, "call", at(0, 23, 45), alarm_before=15)
        task("Morning team meeting", owner, owner, due=at(1, 9, 30), repeat="weekdays", alarm_before=10)
        task("Weekly sales report", owner, staff, "staff", at(2, 16), [("Collect numbers from each desk", False), ("Send to the owner", False)], repeat="weekly", alarm_before=30)
        task("Reply to all Dashain offer questions", owner, chat, "messenger", at(1, 12))
        task("Film the Sauraha jungle walk", owner, video, "video", at(3, 7), priority=2, alarm_before=60)
        task("Waiting for the hotel's room list", owner, res2, "reservation", at(-1, 15), status="blocked", priority=2)
        task("Renew the domain name", owner, it, "it_manager", at(4, 10), alarm_before=1440)
        for title, everyone, people, day, done in (
            ("Read the new refund rules", True, services.all_staff(company, owner), at(1, 17), (res, chat)),
            ("Prepare the Lumbini group folder", False, [res, res2, staff], at(2, 15), (res2,)),
        ):
            group = task(title, owner, due=day, steps=[("Read it all", False), ("Ask if something is unclear", False)], group=True, everyone=everyone, alarm_before=60)
            services.add_people(group, people, owner)
            for part in services.inside(group):
                part.part_of = group
                if part.assignee in done:
                    services.change_status(part, "done", part.assignee)
        Notification.objects.filter(user__company=company).delete()
        task("Pay the electricity bill", owner, owner, due=at(2, 11), alarm_before=60)

        room = Room.objects.create(company=company, kind="team")
        pair = Room.objects.create(company=company, kind="direct", a=owner, b=it)
        for i, (r, who, text) in enumerate([
            (room, owner, "Good morning everyone. The Lumbini group comes first today."), (room, res, "On it. I am waiting for the airline's fare."),
            (pair, it, "The printer needs a new cable. I will buy one at lunch."), (room, chat, "Many questions about the Dashain offer this morning."),
        ]):
            m = Message.objects.create(room=r, sender=who, text=text)
            Message.objects.filter(pk=m.pk).update(created_at=now - timedelta(minutes=50 - i * 9))
        self.stdout.write(f"{company.name}: the owner signs in as owner, staff with their email such as nabin@example.com (IT manager) or sunita@example.com, password {PASSWORD}")
