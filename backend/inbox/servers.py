"""Find the mail server of an address, so nobody has to know what IMAP is.

The big services are known. For every other domain the places are tried where its mail usually is: the
service its new mail goes to, and the web host with its webmail. A domain can have both.
"""
import ipaddress
import re
import socket

import dns.exception
import dns.resolver

IMAP_PORT = 993
KNOWN = {  # imap, smtp
    "google": [("imap.gmail.com", "smtp.gmail.com")],
    "yahoo": [("imap.mail.yahoo.com", "smtp.mail.yahoo.com")],
    "icloud": [("imap.mail.me.com", "smtp.mail.me.com")],
    "zoho.com": [("imappro.zoho.com", "smtppro.zoho.com"), ("imap.zoho.com", "smtp.zoho.com")],
    "zoho.eu": [("imappro.zoho.eu", "smtppro.zoho.eu"), ("imap.zoho.eu", "smtp.zoho.eu")],
    "zoho.in": [("imappro.zoho.in", "smtppro.zoho.in"), ("imap.zoho.in", "smtp.zoho.in")],
    "microsoft": [],  # takes no passwords from other programs since 2024
}
ADDRESSES = {
    "gmail.com": "google", "googlemail.com": "google", "yahoo.com": "yahoo", "ymail.com": "yahoo", "icloud.com": "icloud", "me.com": "icloud", "mac.com": "icloud",
    "zohomail.com": "zoho.com", "zoho.com": "zoho.com", "outlook.com": "microsoft", "hotmail.com": "microsoft", "live.com": "microsoft", "msn.com": "microsoft",
}
RECEIVERS = (  # the end of the server name that receives mail for a domain
    ("google.com", "google"), ("googlemail.com", "google"), ("outlook.com", "microsoft"), ("yahoodns.net", "yahoo"),
    ("zoho.com", "zoho.com"), ("zoho.eu", "zoho.eu"), ("zoho.in", "zoho.in"),
)
KEEPS_SENT = ("gmail.com", "zoho.com", "zoho.eu", "zoho.in", "yahoo.com")  # these file a sent email by themselves
NAME = re.compile(r"(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")


def public_address(host):
    """The address to connect to, or None. Only the open internet, never this server's own network."""
    try:
        found = [r[4][0] for r in socket.getaddrinfo(host, IMAP_PORT, type=socket.SOCK_STREAM)]
    except (OSError, UnicodeError):
        return None
    found.sort(key=lambda a: ":" in a)  # many hosts have no IPv6
    return found[0] if found and all(ipaddress.ip_address(a.split("%")[0]).is_global for a in found) else None


def receivers(domain):
    """Servers that receive new mail for a domain, most important first."""
    try:
        answer = dns.resolver.resolve(domain, "MX", lifetime=5)
    except dns.exception.DNSException:
        return []
    return [r.exchange.to_text(omit_final_dot=True).lower() for r in sorted(answer, key=lambda r: r.preference)]


def service_of(domain):
    """Who receives the mail of a domain: one of KNOWN, or "" for a mail server of its own."""
    if domain in ADDRESSES:
        return ADDRESSES[domain], []
    names = receivers(domain)
    for name in names:
        for end, service in RECEIVERS:
            if name == end or name.endswith(f".{end}"):
                return service, names
    return "", names


def places(domain):
    """The service of a domain, and pairs of imap and smtp servers in the order to try."""
    service, names = service_of(domain)
    if domain in ADDRESSES:
        return service, KNOWN[service]
    own = [(f"mail.{domain}", f"mail.{domain}"), (f"imap.{domain}", f"smtp.{domain}"), (domain, domain)]
    if not service:
        own += [(n, n) for n in names[:2] if NAME.fullmatch(n)]
    return service, [*KNOWN.get(service, []), *own]
