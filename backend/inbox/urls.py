from django.urls import path

from . import views

urlpatterns = [
    path("mail/", views.ConnectView.as_view()),
    path("mail/google/", views.GoogleView.as_view()),
    path("mail/google/back/", views.google_back),
    path("mail/list/", views.ListView.as_view()),
    path("mail/send/", views.SendView.as_view()),
    path("mail/<str:folder>/<int:uid>/", views.OneView.as_view()),
    path("mail/file/<str:token>/", views.mail_file),
]
