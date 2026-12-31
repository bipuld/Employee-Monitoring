"""The calendar, its events, and the weather at the office."""
from datetime import date, timedelta

from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.regions import zone
from core.views import IsManager, IsMember

from . import bs, festivals, services, sky, weather
from .models import Entry, Moved
from .places import PLACES

EDGE = date(1944, 1, 1), date(2034, 3, 1)


def number(request, name, default):
    try:
        return int(request.query_params.get(name, default))
    except ValueError:
        raise ValidationError({name: ["A number."]})


def iso(text, name="date"):
    try:
        day = date.fromisoformat(str(text))
    except ValueError:
        raise ValidationError({name: ["A date such as 2027-01-15."]})
    if not EDGE[0] <= day <= EDGE[1]:
        raise ValidationError({name: ["Between 1944 and 2034."]})
    return day


def about(day):
    """One date in both calendars."""
    y, m, d = bs.to_bs(day)
    n = sky.tithi(day)
    name, name_ne = sky.tithi_name(n)
    return {
        "ad": day, "year": y, "month": m, "day": d, "day_ne": bs.digits(d), "month_name": bs.MONTHS[m - 1], "month_name_ne": bs.MONTHS_NE[m - 1], "year_ne": bs.digits(y),
        "weekday": (day.weekday() + 1) % 7, "weekday_ne": bs.DAYS_NE[day.weekday()], "tithi": n, "tithi_name": name, "tithi_name_ne": name_ne,
    }


class CalendarView(APIView):
    """One month. `system=bs` (the usual in Nepal) or `system=ad`, with `year` and `month` in it."""

    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        company = request.user.company
        today = timezone.localdate()
        system = request.query_params.get("system") or ("bs" if services.nepali(company) else "ad")
        now = bs.to_bs(today) if system == "bs" else (today.year, today.month)
        year, month = number(request, "year", now[0]), number(request, "month", now[1])
        if not 1 <= month <= 12:
            raise ValidationError({"month": ["1 to 12."]})
        try:
            if system == "bs":
                first, length = bs.to_ad(year, month, 1), bs.month_length(year, month)
            else:
                first = date(year, month, 1)
                length = (date(year + month // 12, month % 12 + 1, 1) - first).days
        except ValueError:
            raise ValidationError({"year": ["Outside the calendar."]})
        last = first + timedelta(days=length - 1)
        if not (EDGE[0] <= first and last <= EDGE[1]):
            raise ValidationError({"year": ["Outside the calendar."]})
        events = services.happenings(company, first, last, request.user)
        days = [{**about(day := first + timedelta(days=n)), "events": services.on(events, day), "today": day == today} for n in range(length)]
        for d in days:
            d["off"] = (d["weekday"] == 6 and services.nepali(company)) or any(e["off"] == "all" for e in d["events"])
        return Response({
            "system": system, "year": year, "month": month, "days": days, "nepali": services.nepali(company),
            "name": bs.MONTHS[month - 1] if system == "bs" else first.strftime("%B"), "name_ne": bs.MONTHS_NE[month - 1], "settled": bs.to_bs(last)[0] <= bs.SETTLED, "listed": bs.to_bs(last)[0] in festivals.LISTED,
        })


class SoonView(APIView):
    """Today in both calendars, and what comes next."""

    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        company, today = request.user.company, timezone.localdate()
        events = services.happenings(company, today, today + timedelta(days=60), request.user)
        return Response({"today": {**about(today), "events": services.on(events, today)}, "zone": str(zone(company)), "nepali": services.nepali(company), "next": [{**e, "bs": about(e["date"])} for e in events if e["date"] > today][:12]})


class ConvertView(APIView):
    """`?ad=2027-01-15` or `?bs=2083-10-01`."""

    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        if "ad" in request.query_params:
            return Response(about(iso(request.query_params["ad"], "ad")))
        try:
            y, m, d = (int(n) for n in request.query_params.get("bs", "").split("-"))
            return Response(about(iso(bs.to_ad(y, m, d), "bs")))
        except ValueError:
            raise ValidationError({"bs": ["There is no such date."]})


class EntrySerializer(serializers.ModelSerializer):
    remind = serializers.ListField(child=serializers.IntegerField(min_value=0, max_value=30), max_length=6, required=False)
    time = serializers.TimeField(required=False, allow_null=True)

    class Meta:
        model = Entry
        fields = ["title", "notes", "kind", "date", "days", "time", "yearly", "everyone", "remind"]

    def validate_date(self, day):
        return iso(day)

    def validate_remind(self, days):
        return sorted(set(days))

    def validate(self, data):
        me = self.context["request"].user
        if data.get("everyone") and not me.manages:
            raise serializers.ValidationError({"everyone": ["Only the owner and the IT manager can add events for all staff."]})
        return data


class EntriesView(APIView):
    permission_classes = [IsMember]

    @extend_schema(request=EntrySerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        form = EntrySerializer(data=request.data, context={"request": request})
        form.is_valid(raise_exception=True)
        entry = form.save(company=request.user.company, created_by=request.user, remind=form.validated_data.get("remind", [0, 1]))
        services.announce(entry, request.user, timezone.localdate())
        services.show(entry.company, entry)
        return Response(services.as_dict(entry, entry.date, request.user), status=201)


class EntryView(APIView):
    permission_classes = [IsMember]

    def entry(self, request, pk):
        entry = get_object_or_404(Entry.objects.select_related("created_by"), pk=pk, company=request.user.company_id)
        if not entry.everyone and entry.created_by_id != request.user.pk:
            raise Http404
        if not services.may_change(request.user, entry):
            raise PermissionDenied("Only its maker or a manager can change this event.")
        return entry

    @extend_schema(request=EntrySerializer, responses=OpenApiTypes.OBJECT)
    def patch(self, request, pk):
        entry = self.entry(request, pk)
        before = (entry.everyone, entry.date, entry.time)
        form = EntrySerializer(entry, data=request.data, partial=True, context={"request": request})
        form.is_valid(raise_exception=True)
        entry = form.save()
        if (entry.everyone, entry.date, entry.time) != before:
            services.announce(entry, request.user, timezone.localdate())
        services.show(entry.company)  # it may have been for everyone before
        return Response(services.as_dict(entry, entry.date, request.user))

    @extend_schema(responses={204: None})
    def delete(self, request, pk):
        entry = self.entry(request, pk)
        entry.delete()
        services.show(request.user.company)
        return Response(status=204)


class FestivalsView(APIView):
    """What this company changed, so that a hidden festival can be found again."""

    permission_classes = [IsManager]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        out = []
        for m in Moved.objects.filter(company=request.user.company).order_by("-year", "key"):
            found = next((f for f in festivals.of_year(m.year) if f["key"] == m.key), None)
            if found:
                out.append({"key": m.key, "year": m.year, "title": found["title"], "title_ne": found["title_ne"], "usual": found["date"], "date": m.date})
        return Response(out)


class FestivalView(APIView):
    """The date of a festival that the government moved. `date` empty: this company does not keep it. DELETE takes the change back."""

    permission_classes = [IsManager]

    def check(self, year, key):
        if not 2002 <= year <= 2089 or not any(f["key"] == key for f in festivals.of_year(year)):
            raise Http404

    @extend_schema(request=OpenApiTypes.OBJECT, responses={204: None})
    def put(self, request, year, key):
        self.check(year, key)
        day = iso(request.data["date"]) if request.data.get("date") else None
        if day and abs(bs.to_bs(day)[0] - year) > 0:
            raise ValidationError({"date": ["In the same Nepali year."]})
        Moved.objects.update_or_create(company=request.user.company, year=year, key=key, defaults={"date": day})
        services.show(request.user.company)
        return Response(status=204)

    @extend_schema(responses={204: None})
    def delete(self, request, year, key):
        Moved.objects.filter(company=request.user.company, year=year, key=key).delete()
        services.show(request.user.company)
        return Response(status=204)


class WeatherView(APIView):
    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        c = request.user.company
        if c.latitude is None or c.longitude is None:
            return Response({"ready": False, "place": ""})
        return Response({**weather.at(c.latitude, c.longitude, zone(c), timezone.now()), "place": c.city or "Office"})


class PlacesView(APIView):
    permission_classes = [IsMember]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response([{"name": n, "latitude": a, "longitude": b} for n, (a, b) in sorted(PLACES.items())])
