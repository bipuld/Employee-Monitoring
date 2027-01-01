"""Transactional email: invitations, codes and account notices.

Through any mail server (Gmail with an app password), or through Brevo over HTTPS where the hosting
company blocks mail ports, as Render does on its free plan. Without either, the app works without email.
"""
import json
import logging
import re
import smtplib
import urllib.error
import urllib.request
from email.utils import parseaddr
from html import escape

from django.conf import settings
from django.core.cache import cache
from django.core.mail import EmailMultiAlternatives

log = logging.getLogger(__name__)

TEXT = {
    "en": {
        "invite": ("{company} invites you to Staff Management System", "Hello {name},", "{by} invites you to work with {company} in Staff Management System. Your role: {role}. Choose your password to start. The link works for {hours} hours and only once.", "Accept the invitation", "If you do not know {company}, ignore this email. Nothing happens without you."),
        "code": ("{code} is your Staff Management System code", "Your code", "Type this code in Staff Management System to confirm your email address. It works for 10 minutes.", "", "If you did not ask for it, ignore this email. Never give the code to anyone."),
        "reset": ("{code} is your code for a new password", "New password", "Type this code in Staff Management System to choose a new password for {name}. It works for 10 minutes.", "", "If you did not ask for it, ignore this email. Your password stays as it is. Never give the code to anyone."),
        "known": ("You already have a Staff Management System account", "Welcome back", "Someone tried to open a new account with this email address, but you already have one. Sign in, or use Forgot password.", "", "If that was not you, you need do nothing."),
        "password": ("Your Staff Management System password was changed", "Hello {name},", "Your password was changed just now, and every other device was signed out.", "", "If that was not you, use Forgot password at once and tell your manager."),
        "moved": ("Your Staff Management System email was changed", "Hello {name},", "Your account no longer uses this email address.", "", "If that was not you, tell your manager at once."),
        "test": ("Staff Management System can send email", "It works", "This is a test from your Staff Management System server.", "", ""),
    },
    "ne": {
        "invite": ("{company} ले तपाईंलाई Staff Management System मा बोलाउँदै", "नमस्ते {name},", "{by} ले तपाईंलाई {company} मा काम गर्न Staff Management System मा बोलाउनुभएको छ। भूमिका: {role}। सुरु गर्न पासवर्ड राख्नुहोस्। यो लिङ्क {hours} घण्टासम्म, एक पटक मात्र चल्छ।", "निमन्त्रणा स्वीकार गर्नुहोस्", "{company} लाई चिन्नुहुन्न भने यो इमेल छोडिदिनुहोस्।"),
        "code": ("तपाईंको Staff Management System कोड {code}", "तपाईंको कोड", "इमेल पुष्टि गर्न यो कोड Staff Management System मा लेख्नुहोस्। १० मिनेटसम्म चल्छ।", "", "तपाईंले नमागेको भए यो इमेल छोडिदिनुहोस्। कोड कसैलाई नदिनुहोस्।"),
        "reset": ("नयाँ पासवर्डको कोड {code}", "नयाँ पासवर्ड", "{name} को नयाँ पासवर्ड राख्न यो कोड Staff Management System मा लेख्नुहोस्। १० मिनेटसम्म चल्छ।", "", "तपाईंले नमागेको भए यो इमेल छोडिदिनुहोस्। पासवर्ड फेरिँदैन। कोड कसैलाई नदिनुहोस्।"),
        "known": ("तपाईंको Staff Management System खाता पहिले नै छ", "फेरि स्वागत छ", "यो इमेलबाट नयाँ खाता खोल्न खोजियो, तर तपाईंको खाता पहिले नै छ। साइन इन गर्नुहोस्, वा पासवर्ड बिर्सनुभयो प्रयोग गर्नुहोस्।", "", "तपाईं होइन भने केही गर्नु पर्दैन।"),
        "password": ("तपाईंको Staff Management System पासवर्ड फेरियो", "नमस्ते {name},", "तपाईंको पासवर्ड भर्खरै फेरियो, र अरू सबै यन्त्रबाट साइन आउट भयो।", "", "तपाईं होइन भने तुरुन्तै पासवर्ड बिर्सनुभयो प्रयोग गर्नुहोस् र कार्यालयलाई भन्नुहोस्।"),
        "moved": ("तपाईंको Staff Management System इमेल फेरियो", "नमस्ते {name},", "तपाईंको खाताले अब यो इमेल प्रयोग गर्दैन।", "", "तपाईं होइन भने तुरुन्तै कार्यालयलाई भन्नुहोस्।"),
        "test": ("Staff Management System ले इमेल पठाउन सक्छ", "चल्यो", "यो तपाईंको Staff Management System सर्भरको परीक्षण हो।", "", ""),
    },
}


# For the phone, below an invitation: a line above, then a card each for Android and iPhone (title, what to do, button).
APPS = {
    "en": {
        "first": "First accept the invitation and choose your password. Then get the app on your phone and sign in with this email address.",
        "android": ("Android phone", "Download the app, open the file and press Install.", "Download for Android"),
        "iphone": ("iPhone", "Open the page in Safari, press Share and then Add to Home Screen. The page shows each step.", "Get it on iPhone"),
        "store": ("iPhone", "Install the app from Apple and open it.", "Download for iPhone"),
        "scan": "Are you reading this on a computer? Point the camera of your phone at this code.",
    },
    "ne": {
        "first": "पहिले निमन्त्रणा स्वीकार गरेर पासवर्ड राख्नुहोस्। त्यसपछि फोनमा एप राखेर यही इमेलले साइन इन गर्नुहोस्।",
        "android": ("एन्ड्रोइड फोन", "एप डाउनलोड गरेर फाइल खोल्नुहोस् र Install थिच्नुहोस्।", "एन्ड्रोइडका लागि डाउनलोड"),
        "iphone": ("आइफोन", "पेज सफारीमा खोलेर Share र त्यसपछि Add to Home Screen थिच्नुहोस्। पेजमा सबै चरण छन्।", "आइफोनमा राख्नुहोस्"),
        "store": ("आइफोन", "एप्पलबाट एप राखेर खोल्नुहोस्।", "आइफोनका लागि डाउनलोड"),
        "scan": "कम्प्युटरमा पढ्दै हुनुहुन्छ? फोनको क्यामेराले यो कोड स्क्यान गर्नुहोस्।",
    },
}


def apps_for(language, link):
    """The line above the cards, and [(title, what to do, button, address)]."""
    words = APPS.get(language, APPS["en"])
    site = settings.PUBLIC_URL or link.partition("/join")[0]
    cards = [(*words["android"], settings.APP_DOWNLOAD_URL)] if settings.APP_DOWNLOAD_URL else []
    cards.append((*words["store"], settings.IPHONE_APP_URL) if settings.IPHONE_APP_URL else (*words["iphone"], f"{site}/iphone"))
    return words["first"], cards


def works():
    """True once a user has verified an address with an email sent by this server."""
    from .models import User

    if not ready():
        return False
    if not cache.get("mail-works"):
        if not User.objects.filter(email_verified=True).exists():
            return False
        cache.set("mail-works", 1, 3600)
    return True


def ready():
    return bool(settings.BREVO_API_KEY or (settings.EMAIL_HOST_USER and settings.EMAIL_HOST_PASSWORD))


def person(user, company=""):
    """Name, subtitle and photo shown at the top of an email."""
    return {"name": user.name, "line": company or (user.company.name if user.company else ""), "photo": f"/api/photo/{user.photo}/" if user.photo else ""}


TILES = ("#ddd4ff", "#c3f0d7", "#c9e3ff", "#ffe699", "#ffd2d9")


def page(language, subject, head, body, foot, code="", button="", link="", who=None, app=()):
    """Render the email using table layout and inline styles for mail client support."""
    e, base = escape, settings.PUBLIC_URL
    font = "font-family:Onest,'Segoe UI',Roboto,Helvetica,Arial,'Noto Sans Devanagari',sans-serif"
    top = f'<p style="margin:0;padding:34px 32px;{font};font-size:34px;font-weight:800;color:#ffffff">Staff Management System<span style="color:#86a8ff">.</span></p>'
    rows = ""
    if who:
        name = e(who["name"])
        face = f'<img src="{e(base + who["photo"])}" width="52" height="52" alt="{name[:1]}" style="display:block;width:52px;height:52px;border-radius:26px;object-fit:cover;border:0">' if base and who["photo"] else (
            f'<div style="width:52px;height:52px;border-radius:26px;background:{TILES[sum(map(ord, who["name"])) % 5]};{font};font-size:22px;font-weight:700;line-height:52px;text-align:center;color:#14171a">{e(who["name"][:1].upper())}</div>')
        rows = (
            '<tr><td style="padding:24px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f3f5;border-radius:24px"><tr>'
            f'<td width="52" style="padding:14px 0 14px 14px">{face}</td><td style="padding:14px;{font}"><div style="font-size:16px;font-weight:700;color:#14171a">{name}</div>'
            f'<div style="font-size:14px;color:#5c646c">{e(who["line"])}</div></td></tr></table></td></tr>'
        )
    act = ""
    if code:
        act = f'<tr><td style="padding:22px 32px 0"><div style="background:#14171a;border-radius:26px;padding:20px 8px;text-align:center;{font};font-size:38px;font-weight:800;letter-spacing:10px;color:#ffffff">{e(code)}</div></td></tr>'
    if link:
        act = (
            f'<tr><td style="padding:24px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#2f6bff" style="border-radius:30px"><a href="{e(link)}" style="display:block;padding:18px 20px;{font};font-size:17px;font-weight:700;color:#ffffff;text-decoration:none">{e(button)}</a></td></tr></table>'
            f'<p style="margin:14px 0 0;{font};font-size:12px;line-height:1.5;color:#5c646c;word-break:break-all">{e(link)}</p></td></tr>'
        )
    if app:
        first, cards = app
        act += f'<tr><td style="padding:26px 32px 0;{font};font-size:15px;line-height:1.55;color:#14171a">{e(first)}</td></tr>'
        for title, how, press, where in cards:
            act += (
                f'<tr><td style="padding:12px 32px 0"><div style="background:#f2f3f5;border-radius:24px;padding:18px 20px;{font}"><div style="font-size:17px;font-weight:700;color:#14171a">{e(title)}</div>'
                f'<div style="padding:4px 0 14px;font-size:14px;line-height:1.5;color:#5c646c">{e(how)}</div>'
                f'<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#14171a" style="border-radius:22px"><a href="{e(where)}" style="display:block;padding:12px 22px;{font};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">{e(press)}</a></td></tr></table></div></td></tr>'
            )
        if base:
            act += (
                f'<tr><td style="padding:22px 32px 0;text-align:center;{font};font-size:14px;line-height:1.5;color:#5c646c">{e(APPS.get(language, APPS["en"])["scan"])}<br>'
                f'<img src="{e(base)}/api/app/qr.png" width="180" height="180" alt="{e(base)}/get" style="display:inline-block;width:180px;height:180px;margin-top:8px;border:0"></td></tr>'
            )
    return (
        f'<!doctype html><html lang="{e(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light only"><title>{e(subject)}</title></head>'
        '<body style="margin:0;padding:0;background:#e9ebee"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e9ebee"><tr><td align="center" style="padding:28px 12px">'
        '<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:32px;overflow:hidden">'
        f'<tr><td bgcolor="#14171a" style="background:#14171a;border-radius:32px 32px 0 0;overflow:hidden">{top}</td></tr>{rows}'
        f'<tr><td style="padding:26px 32px 0;{font}"><h1 style="margin:0 0 8px;font-size:25px;line-height:1.25;letter-spacing:-.4px;color:#14171a">{e(head)}</h1><p style="margin:0;font-size:16px;line-height:1.6;color:#14171a">{e(body)}</p></td></tr>{act}'
        f'<tr><td style="padding:22px 32px 32px;{font}"><p style="margin:0;padding-top:18px;border-top:1px solid #ecedef;font-size:13px;line-height:1.6;color:#5c646c">{e(foot)}</p></td></tr></table>'
        '</td></tr></table></body></html>'
    )


def _brevo(to, subject, text, html):
    name, address = parseaddr(settings.DEFAULT_FROM_EMAIL)
    wish = urllib.request.Request(
        "https://api.brevo.com/v3/smtp/email",
        json.dumps({"sender": {"name": name or "Staff Management System", "email": address}, "to": [{"email": to}], "subject": subject, "textContent": text, "htmlContent": html}).encode(),
        {"api-key": settings.BREVO_API_KEY, "Content-Type": "application/json", "Accept": "application/json"},
    )
    urllib.request.urlopen(wish, timeout=12).close()


def _reason(e):
    """Why the mail server refused, without email addresses."""
    said = ""
    if isinstance(e, urllib.error.HTTPError):
        try:
            said = str(json.loads(e.read()).get("message", ""))
        except (OSError, ValueError, AttributeError):
            pass
    text = " ".join(filter(None, [type(e).__name__, str(getattr(e, "code", "") or getattr(e, "smtp_code", "")), said]))
    return re.sub(r"\S+@\S+", "(address)", text)[:300]


def attempt(to, kind, language="en", link="", who=None, problems=None, **words):
    """"sent" when the mail server took it, "later" when it is worth another try, or "never".

    Never raises, and never writes the address to the log. Reasons for a failure are added to `problems`.
    """
    text = TEXT.get(language, TEXT["en"])
    words = {k: " ".join(str(v).split())[:120] for k, v in words.items()}  # nobody can add lines to a header
    subject, head, body, button, foot = (part.format(**words) for part in text[kind])
    code = words.get("code", "")
    app = apps_for(language, link) if kind == "invite" else ()
    phones = [app[0], *(f"{title}: {how}\n{where}" for title, how, _, where in app[1])] if app else []
    plain = "\n\n".join(filter(None, [head, body, code, link, *phones, foot]))
    html = page(language, subject, head, body, foot, code, button, link, who, app)
    try:
        if settings.BREVO_API_KEY:
            _brevo(to, subject, plain, html)
        else:
            mail = EmailMultiAlternatives(subject, plain, settings.DEFAULT_FROM_EMAIL, [to])
            mail.attach_alternative(html, "text/html")
            mail.send()
        return "sent"
    except (OSError, smtplib.SMTPException, ValueError) as e:
        reason = _reason(e)
        log.error("Email could not be sent: %s", reason)
        if problems is not None:
            problems.append(reason)
        # Permanent errors, such as a bad key or unknown address, are not retried.
        code = getattr(e, "code", 0) if isinstance(e, urllib.error.HTTPError) else getattr(e, "smtp_code", 0)
        refused = isinstance(e, (ValueError, smtplib.SMTPRecipientsRefused)) or (isinstance(e, urllib.error.HTTPError) and 400 <= code < 500 and code != 429) or 500 <= code < 600 and isinstance(e, smtplib.SMTPResponseException)
        return "never" if refused else "later"


def send(*args, **words):
    """Send synchronously. Return True if the mail server accepted it."""
    return attempt(*args, **words) == "sent"


def later(*args, mark=None, **words):
    """Send in the background with retries. Also keeps response times constant."""
    from . import jobs, tasks

    jobs.run(tasks.send_mail, args, words, mark)
