from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import ai_views, files, views

router = DefaultRouter()
router.register("tasks", views.TaskViewSet, "task")

urlpatterns = [
    path("alarms/", views.AlarmsView.as_view()),
    path("desks/", views.DesksView.as_view()),
    path("desks/<slug:key>/", views.DeskView.as_view()),
    path("summary/", views.SummaryView.as_view()),
    path("dashboard/", views.DashboardView.as_view()),
    path("ai/", ai_views.AiView.as_view()),
    path("ai/task/", ai_views.AiTaskView.as_view()),
    path("ai/voice/", ai_views.AiVoiceView.as_view()),
    path("ai/photo/", ai_views.AiPhotoView.as_view()),
    path("ai/steps/", ai_views.AiStepsView.as_view()),
    path("ai/reply/", ai_views.AiReplyView.as_view()),
    path("ai/day/", ai_views.AiDayView.as_view()),
    path("ai/ask/", ai_views.AiAskView.as_view()),
    path("ai/mail/", ai_views.AiMailView.as_view()),
    path("ai/write/", ai_views.AiWriteView.as_view()),
    path("task-files/<str:token>/", files.serve),
    path("", include(router.urls)),
]
