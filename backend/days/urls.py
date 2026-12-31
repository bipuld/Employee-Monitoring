from django.urls import path

from . import views

urlpatterns = [
    path("calendar/", views.CalendarView.as_view()),
    path("calendar/soon/", views.SoonView.as_view()),
    path("calendar/convert/", views.ConvertView.as_view()),
    path("calendar/events/", views.EntriesView.as_view()),
    path("calendar/events/<int:pk>/", views.EntryView.as_view()),
    path("calendar/festivals/", views.FestivalsView.as_view()),
    path("calendar/festivals/<int:year>/<slug:key>/", views.FestivalView.as_view()),
    path("weather/", views.WeatherView.as_view()),
    path("places/", views.PlacesView.as_view()),
]
