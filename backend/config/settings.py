"""Django settings. Anything environment-specific is read from environment variables."""
import os
import re
import sys
from datetime import timedelta
from email.utils import parseaddr
from pathlib import Path

import dj_database_url
from celery.schedules import crontab
from django.core.exceptions import ImproperlyConfigured
from django.templatetags.static import static
from django.urls import reverse_lazy

BASE_DIR = Path(__file__).resolve().parent.parent


def load_env_file(path):
    """Load backend/.env for local development. Existing environment variables take precedence."""
    if not path.is_file() or "test" in sys.argv:
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        name, sep, value = line.partition("=")
        if sep and not name.lstrip().startswith("#"):
            os.environ.setdefault(name.strip(), value.strip().strip('"'))


def load_secret_files(folder):
    """Load secrets mounted as files (Render Secret Files, Docker secrets), one file per setting."""
    try:
        files = [f for f in folder.iterdir() if re.fullmatch(r"[A-Z][A-Z0-9_]+", f.name) and f.is_file()]
    except OSError:
        return
    for file in files:
        try:
            value = file.read_text(encoding="utf-8-sig").strip()
        except (OSError, UnicodeDecodeError) as problem:
            print(f"Can't read the secret file {file.name}: {type(problem).__name__}", file=sys.stderr)
            continue
        value = value.removeprefix(f"{file.name}=").strip().strip("\"'")
        if value:
            os.environ.setdefault(file.name, value)


if "test" not in sys.argv:
    load_secret_files(Path("/etc/secrets"))
load_env_file(BASE_DIR / ".env")
# Windows: add the PostgreSQL client libraries to PATH for the database driver.
if os.environ.get("POSTGRES_BIN"):
    os.environ["PATH"] = os.environ["POSTGRES_BIN"] + os.pathsep + os.environ.get("PATH", "")


def env_bool(name, default=False):
    return os.environ.get(name, str(default)).lower() in {"1", "true", "yes", "on"}


def env_list(name, default=""):
    return [v.strip() for v in os.environ.get(name, default).split(",") if v.strip()]


DEBUG = env_bool("DEBUG", False)
SECRET_KEY = os.environ.get("SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise ImproperlyConfigured("Set SECRET_KEY (or DEBUG=1 for local development).")
    SECRET_KEY = "local-development-only-key-never-use-this-on-a-server"

ALLOWED_HOSTS = env_list("ALLOWED_HOSTS", "*" if DEBUG else "")
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS")
# Render provides the public hostname.
if os.environ.get("RENDER_EXTERNAL_HOSTNAME"):
    ALLOWED_HOSTS.append(os.environ["RENDER_EXTERNAL_HOSTNAME"])
    CSRF_TRUSTED_ORIGINS.append("https://" + os.environ["RENDER_EXTERNAL_HOSTNAME"])
# Let free-tier databases go idle, see core/rest.py.
DATABASE_RESTS = env_bool("DATABASE_RESTS")
# Render sits behind Cloudflare, which sets CF-Connecting-IP to the client address.
BEHIND_CLOUDFLARE = env_bool("BEHIND_CLOUDFLARE", bool(os.environ.get("RENDER")))
CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS")
CORS_ALLOW_ALL_ORIGINS = DEBUG
CORS_EXPOSE_HEADERS = ["Content-Disposition"]

INSTALLED_APPS = [
    "daphne",
    "core",
    "work",
    "inbox",
    "days",
    "unfold",
    "unfold.contrib.filters",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "drf_spectacular",
    "channels",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "core.middleware.HealthCheck",
    "core.middleware.ClientAddress",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ]
        },
    }
]

DATABASES = {
    "default": dj_database_url.config(
        default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}", conn_max_age=60, conn_health_checks=True  # a cloud database may sleep and drop the line
    )
}
if DATABASES["default"]["ENGINE"].endswith("sqlite3"):
    DATABASES["default"].setdefault("OPTIONS", {}).update(
        {"transaction_mode": "IMMEDIATE", "timeout": 20}
    )
elif "-pooler." in (DATABASES["default"].get("HOST") or ""):
    DATABASES["default"]["DISABLE_SERVER_SIDE_CURSORS"] = True  # Neon's shared connections cannot keep them

# Redis holds the cache, the job queue and the live updates. Without it all three
# live in memory, which only works with a single server process (local development).
REDIS_URL = os.environ.get("REDIS_URL", "")
if REDIS_URL:
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            # Waiting for a message takes up to 5 seconds, so the timeout must be longer.
            "CONFIG": {"hosts": [{"address": REDIS_URL, "socket_timeout": 20}]},
        }
    }
    CACHES = {
        "default": {
            "BACKEND": "core.cache.SafeRedisCache",
            "LOCATION": REDIS_URL,
            "KEY_PREFIX": "sms",
            "OPTIONS": {"socket_connect_timeout": 1, "socket_timeout": 2, "health_check_interval": 30},
        }
    }
else:
    CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}

# Celery, see core/jobs.py. WORKER_INSIDE=0 is for a separate worker process.
CELERY_BROKER_URL = os.environ.get("CELERY_BROKER_URL", "") or REDIS_URL or "memory://"
CELERY_INSIDE = "test" not in sys.argv and (CELERY_BROKER_URL == "memory://" or env_bool("WORKER_INSIDE", not os.environ.get("CELERY_BROKER_URL")))
WORKER_THREADS = int(os.environ.get("WORKER_THREADS", "") or (8 if REDIS_URL else 4))
CELERY_TASK_ALWAYS_EAGER = "test" in sys.argv
CELERY_TASK_IGNORE_RESULT = True
CELERY_TASK_SOFT_TIME_LIMIT = None if CELERY_INSIDE else 120
CELERY_TASK_ACKS_LATE = True  # a worker that dies in the middle leaves the work for the next one
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_WORKER_HIJACK_ROOT_LOGGER = False
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_BROKER_CONNECTION_MAX_RETRIES = None  # keep trying after a Redis restart
CELERY_BROKER_POOL_LIMIT = 4  # the free Redis plan allows 50 connections
CELERY_TASK_PUBLISH_RETRY_POLICY = {"max_retries": 1, "interval_start": 0, "interval_max": 0.2}
# Polling interval of the in-memory queue. Not used with Redis.
CELERY_BROKER_TRANSPORT_OPTIONS = {"polling_interval": 0.1} if CELERY_BROKER_URL == "memory://" else {"socket_connect_timeout": 2, "visibility_timeout": 7200}
CELERY_TIMEZONE = os.environ.get("TIME_ZONE", "Asia/Kathmandu")
CELERY_BEAT_SCHEDULE = {
    "tidy": {"task": "core.tasks.tidy", "schedule": crontab(hour=3, minute=15)},
    "mail": {"task": "inbox.tasks.look", "schedule": 120.0, "options": {"expires": 100}},
    "calendar": {"task": "days.tasks.remind", "schedule": 60.0, "options": {"expires": 50}},
    "alarms": {"task": "work.tasks.ring", "schedule": 20.0, "options": {"expires": 15}},
}
AUTH_USER_MODEL = "core.User"
AUTHENTICATION_BACKENDS = ["core.accounts.LockingBackend"]
# Scrypt is as strong as PBKDF2 at Django's settings but faster on a small server.
# Old hashes stay valid and are converted at the next sign-in.
PASSWORD_HASHERS = ["django.contrib.auth.hashers.ScryptPasswordHasher", "django.contrib.auth.hashers.PBKDF2PasswordHasher"]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
     "OPTIONS": {"user_attributes": ("username", "phone", "name")}},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "core.auth.CompanyAuth"
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.ScopedRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "login": os.environ.get("LOGIN_RATE", "10/min"),
        "register": os.environ.get("REGISTER_RATE", "10/hour"),
        "code": os.environ.get("CODE_RATE", "30/hour"),
        "mail": os.environ.get("MAIL_RATE", "100/hour"),  # emails that one person sends
        "ai": os.environ.get("AI_RATE", "40/hour"),  # each person; all companies share the limit of one key
        "public": "60/min",
        "media": "600/hour",
            },
    # Number of trusted proxies, so rate limits apply to the real client address.
    "NUM_PROXIES": int(os.environ.get("NUM_PROXIES", "1" if BEHIND_CLOUDFLARE else "0")),
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=30),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=30),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "CHECK_REVOKE_TOKEN": True,  # a new password signs out every device
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Staff Management System API",
    "DESCRIPTION": "Tasks, alarms, messages and calls for a team.",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
}

LOGIN_REDIRECT_URL = "/admin/"  # only the control panel uses these sign-in pages
LANGUAGE_CODE = "en-us"
TIME_ZONE = os.environ.get("TIME_ZONE", "Asia/Kathmandu")
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
# Built portal (`npm run build` in portal/), served from the same origin.
WEB_APP = Path(os.environ.get("WEB_APP", BASE_DIR.parent / "portal" / "dist"))
if WEB_APP.is_dir():
    WHITENOISE_ROOT = WEB_APP
    WHITENOISE_MIMETYPES = {".webmanifest": "application/manifest+json"}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Push goes out through Expo's push service. Off by default so tests and local
# runs never call the network.
PUSH_ENABLED = env_bool("PUSH_ENABLED", False)
# JSON key of a Firebase service account. Wakes Android phones for calls and messages, see core/firebase.py.
FIREBASE_KEY = os.environ.get("FIREBASE_KEY", "").strip()
# Largest video in a message. Videos are kept in the database, so mind its size.
MAX_VIDEO_MB = int(os.environ.get("MAX_VIDEO_MB", "50"))
# Largest file on a task. These are kept in the database too. The website and the app check the same size.
MAX_TASK_FILE_MB = 10

# Voice and video calls. STUN finds a direct path; TURN carries the call when
# there is none, which is common on mobile networks. See docs/DEPLOY.md.
STUN_URL = os.environ.get("STUN_URL", "stun:stun.l.google.com:19302")
TURN_URL = os.environ.get("TURN_URL", "")
TURN_SECRET = os.environ.get("TURN_SECRET", "")
# Or the relay of Cloudflare: no server of your own to run, only a key.
TURN_KEY_ID = os.environ.get("TURN_KEY_ID", "").strip()
TURN_KEY_TOKEN = os.environ.get("TURN_KEY_TOKEN", "").strip()

# Optional: password reset codes by text message (sparrowsms.com). Without it codes
# only go out by email.
SPARROW_SMS_TOKEN = os.environ.get("SPARROW_SMS_TOKEN", "")
# Public base URL, used for images in emails. Set automatically on Render.
PUBLIC_URL = (os.environ.get("PUBLIC_URL") or os.environ.get("RENDER_EXTERNAL_URL", "")).rstrip("/")
# Download URL of the Android app, included in invitation emails. Leave empty to omit it.
APP_DOWNLOAD_URL = os.environ.get("APP_DOWNLOAD_URL", "").strip()
# Address of the iPhone app at Apple (TestFlight or App Store). Without it, invitations show how to put the website on the home screen.
IPHONE_APP_URL = os.environ.get("IPHONE_APP_URL", "").strip()
# Email, see core/mail.py. Gmail requires an app password.
EMAIL_HOST = os.environ.get("EMAIL_HOST", "smtp.gmail.com")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_USE_SSL = EMAIL_PORT == 465
EMAIL_USE_TLS = not EMAIL_USE_SSL
EMAIL_TIMEOUT = 12
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "").strip()
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "").replace(" ", "")  # Google shows it in four groups
BREVO_API_KEY = os.environ.get("BREVO_API_KEY", "").strip()
RELAY_PER_DAY = int(os.environ.get("RELAY_PER_DAY", "80"))  # emails of one company from connected mailboxes, see inbox/relay.py
# EMAIL_FROM may be written as an address or as "Name <address>".
DEFAULT_FROM_EMAIL = f"Staff Management System <{parseaddr(os.environ.get('EMAIL_FROM', ''))[1] or EMAIL_HOST_USER or 'sms@localhost'}>"
# SMS outside Nepal, via Twilio.
# Assistant (work/ai.py). Groq's free plan is the standard; AI_URL takes any service with the same kind of address.
AI_KEY = os.environ.get("GROQ_API_KEY", "").strip()
AI_URL = (os.environ.get("AI_URL", "").strip() or "https://api.groq.com/openai/v1").rstrip("/")
AI_MODELS = [m.strip() for m in (os.environ.get("AI_MODELS", "").strip() or "openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b").split(",") if m.strip()]
# Speech and photos. "off" hides the microphone or the camera, for a service that has no such model.
AI_VOICE_MODELS = [m.strip() for m in (os.environ.get("AI_VOICE_MODELS", "").strip() or "whisper-large-v3,whisper-large-v3-turbo").split(",") if m.strip() not in ("", "off")]
AI_PHOTO_MODELS = [m.strip() for m in (os.environ.get("AI_PHOTO_MODELS", "").strip() or "qwen/qwen3.8-27b").split(",") if m.strip() not in ("", "off")]
# Encrypts stored mailbox passwords. Derived from SECRET_KEY if empty. Changing it invalidates saved mailboxes.
MAILBOX_KEY = os.environ.get("MAILBOX_KEY", "")
# Staff open their Google mailbox by signing in, see inbox/google.py and docs/DEPLOY.md. Without these they need an app password.
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
TWILIO_SID = os.environ.get("TWILIO_SID", "")
TWILIO_TOKEN = os.environ.get("TWILIO_TOKEN", "")
TWILIO_FROM = os.environ.get("TWILIO_FROM", "")
SPARROW_SMS_FROM = os.environ.get("SPARROW_SMS_FROM", "")

# Optional contact (email or URL) sent to the weather API, see days/weather.py.
WEATHER_CONTACT = os.environ.get("WEATHER_CONTACT", "").strip()

# Default country for new companies: NP or US.
DEFAULT_COUNTRY = os.environ.get("DEFAULT_COUNTRY", "NP")
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_REDIRECT_EXEMPT = [r"^healthz$"]  # health checks come from inside, without HTTPS
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", True)
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = int(os.environ.get("SECURE_HSTS_SECONDS", "3600"))

# Admin site theme. The dashboard is in core/panel.py.
def _go(title, icon, name, badge=None):
    entry = {"title": title, "icon": icon, "link": reverse_lazy(f"admin:{name}")}
    return {**entry, "badge": f"core.panel.{badge}", "badge_variant": "danger"} if badge else entry


UNFOLD = {
    "SITE_TITLE": "Staff Management System",
    "SITE_HEADER": "Staff Management System",
    "SITE_SUBHEADER": "Control panel",
    "SITE_ICON": lambda request: static("core/icon.svg"),
    "SITE_FAVICONS": [{"rel": "icon", "type": "image/svg+xml", "href": lambda request: static("core/icon.svg")}],
    "SITE_URL": "/",
    "SHOW_HISTORY": True,
    "SHOW_BACK_BUTTON": True,
    "DASHBOARD_CALLBACK": "core.panel.dashboard",
    "STYLES": [lambda request: static("core/panel.css")],
    "COMMAND": {"search_models": True},
    "COLORS": {
        "primary": {
            "50": "#eef3ff", "100": "#dce6ff", "200": "#bdd0ff", "300": "#92b1ff", "400": "#86a8ff",
            "500": "#2f6bff", "600": "#2457d6", "700": "#1e48b3", "800": "#1b3b8c", "900": "#1a336f",
            "950": "#111f45",
        }
    },
    "SIDEBAR": {
        "show_search": True,
        "show_all_applications": False,
        "navigation": [
            {"items": [_go("Dashboard", "dashboard", "index"), {"title": "Open the portal", "icon": "open_in_new", "link": "/", "permission": lambda request: bool(request.user.company_id)}]},
            {"title": "Companies", "separator": True, "items": [
                _go("All companies", "apartment", "core_company_changelist"), _go("Departments", "lan", "core_department_changelist"), _go("Add a company", "domain_add", "core_company_add"),
            ]},
            {"title": "Work", "separator": True, "items": [
                _go("Tasks", "task_alt", "work_task_changelist", "late"), _go("Send a task", "send", "work_task_add"), _go("Activity", "history", "work_event_changelist"),
            ]},
            {"title": "Calendar", "separator": True, "items": [
                _go("Events for all staff", "event", "days_entry_changelist"), _go("Moved festivals", "edit_calendar", "days_moved_changelist"),
            ]},
            {"title": "People", "separator": True, "items": [
                _go("Staff", "group", "core_user_changelist"), _go("Invitations", "person_add", "core_invitation_changelist"), _go("Mailboxes", "mail", "inbox_mailaccount_changelist"), _go("Calls", "call", "core_call_changelist"),
            ]},
            {"title": "System", "separator": True, "items": [
                _go("Admin history", "policy", "admin_logentry_changelist"),
            ]},
        ],
    },
}

if "test" in sys.argv:
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]  # speed only
    PUSH_ENABLED = False
    FIREBASE_KEY = ""
