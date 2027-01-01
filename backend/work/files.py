"""Files of a task. They are kept in the database and served through short-lived signed links."""
import re

from django.conf import settings
from django.core import signing
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.http import content_disposition_header

from core.serializers import picture_type

from .models import TaskFile

SECRET = "task-file"
LINK_SECONDS = 2 * 3600
MOST = 20  # for each task


def limit():
    return settings.MAX_TASK_FILE_MB * 1_000_000


def content_type(data):
    """Only photos are shown in place. Everything else is a download, so uploads cannot run on this origin."""
    return picture_type(data) or "application/octet-stream"


def clean_name(name, kind):
    name = re.sub(r"[\x00-\x1f\x7f/\\]", "_", name).strip()[-150:].strip()
    return name or ("photo." + kind.rpartition("/")[2] if kind.startswith("image/") else "file")


def path(file):
    return f"/api/task-files/{signing.dumps(file.pk, salt=SECRET)}/"


def serve(request, token):
    """The link is the permission, because an image or a browser download cannot send a token."""
    try:
        pk = signing.loads(token, salt=SECRET, max_age=LINK_SECONDS)
    except signing.BadSignature:
        raise Http404
    file = get_object_or_404(TaskFile, pk=pk)
    r = HttpResponse(bytes(file.data), content_type=file.content_type)
    r["Cache-Control"] = "private, max-age=7200"
    r["Cross-Origin-Resource-Policy"] = "cross-origin"
    r["Content-Disposition"] = content_disposition_header(not file.photo, file.name)
    return r
