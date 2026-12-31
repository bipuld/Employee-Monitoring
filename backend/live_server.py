"""The server on Render, for live.py: its logs, deploys and restarts.

The free plan has no shell on the server, so this uses Render's API with a key from
https://dashboard.render.com/u/settings#api-keys
"""
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.render.com/v1"
NAME = "staff-management-system"  # as in render.yaml
COMMANDS = {"status", "logs", "deploys", "deploy", "restart"}


def call(key, path, method="GET", body=None, **query):
    url = f"{API}{path}?{urllib.parse.urlencode(query, doseq=True)}"
    headers = {"Authorization": f"Bearer {key}", "Accept": "application/json", "Content-Type": "application/json"}
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data, headers, method=method), timeout=30) as answer:
            text = answer.read()
    except urllib.error.HTTPError as e:
        if e.code == 401:
            sys.exit("Render does not accept the API key. Save a new one: live key")
        sys.exit(f"Render answered with error {e.code}. Try again in a minute.")
    except OSError:
        sys.exit("Render cannot be reached. Check the internet connection.")
    return json.loads(text) if text.strip() else None


def find_service(key):
    rows = [row["service"] for row in call(key, "/services", type="web_service", limit=100)]
    ours = [s for s in rows if s["name"].startswith(NAME)] or rows
    if len(ours) != 1:
        sys.exit(f"Expected one web service named {NAME} in this Render account, found {len(ours)}.")
    return ours[0]


def clean(text):
    """Log lines contain what visitors sent, so remove codes that could control the terminal."""
    text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
    return "".join(c for c in text if c.isprintable() or c == "\t")


def show_logs(key, service, words, follow):
    base = {"ownerId": service["ownerId"], "resource": service["id"], "limit": 100}
    if words:
        base["text"] = words
    rows = sorted(call(key, "/logs", **base)["logs"], key=lambda r: r["timestamp"])
    seen, newest = set(), None
    while True:
        for row in rows:
            if row["id"] not in seen:
                seen.add(row["id"])
                newest = row["timestamp"]
                print(newest[:19].replace("T", " "), clean(row["message"]))
        if not follow:
            print(f"({len(rows)} lines, times in UTC)" if rows else "Nothing in the last hour.")
            return
        time.sleep(5)
        since = {"startTime": newest} if newest else {}
        rows = sorted(call(key, "/logs", direction="forward" if newest else "backward", **since, **base)["logs"], key=lambda r: r["timestamp"])


def show_deploys(key, service, count):
    for row in call(key, f"/services/{service['id']}/deploys", limit=count):
        d = row["deploy"]
        title = ((d.get("commit") or {}).get("message") or "").splitlines()
        print(f"{(d.get('createdAt') or '')[:19].replace('T', ' ')}  {d.get('status', ''):18}  {clean(title[0])[:70] if title else ''}")


def show_status(key, service):
    url = service.get("serviceDetails", {}).get("url", "")
    print(f"{service['name']}  {url}")
    start = time.monotonic()
    try:
        with urllib.request.urlopen(f"{url}/healthz", timeout=90) as answer:
            print(f"Healthy, answered in {time.monotonic() - start:.1f} s" if answer.status == 200 else "Not healthy")
    except (OSError, ValueError):
        print("Does not answer. See: live logs")
    print("Last deploy:")
    show_deploys(key, service, 1)


def run(args, key):
    command, rest = args[0], args[1:]
    service = find_service(key)
    if command == "status":
        show_status(key, service)
    elif command == "logs":
        words = " ".join(a for a in rest if a != "-f")
        try:
            show_logs(key, service, words, "-f" in rest)
        except KeyboardInterrupt:
            print("Stopped.")
    elif command == "deploys":
        show_deploys(key, service, 10)
    else:
        what = "Restart the live server" if command == "restart" else "Deploy the newest code from GitHub"
        if input(f"{what}? Type yes: ").strip().lower() != "yes":
            sys.exit("Stopped. Nothing was changed.")
        if command == "restart":
            call(key, f"/services/{service['id']}/restart", "POST")
        else:
            call(key, f"/services/{service['id']}/deploys", "POST", {})
        print("Started. It takes a few minutes: live status")
