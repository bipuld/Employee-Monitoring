#!/usr/bin/env python
"""manage.py for the live database, and commands for the server on Render.

python live.py setup               connect to the live database, asks for its link or password
python live.py shell               Python with all models
python live.py query               type SQL, reading only
python live.py query "SELECT ..."  one question
python live.py query --write "UPDATE ..."
python live.py createsuperuser     and every other command of manage.py
python live.py flush               deletes everything, after you type the name of the database

python live.py key                 save the API key of Render, for the commands below
python live.py status              is the server up, and what runs there
python live.py logs                the last 100 lines. -f keeps going, a word filters: logs error
python live.py deploys             the last deploys
python live.py restart             restart the server
python live.py deploy              deploy the newest code

The link and the key stay in backend/.env.live on this computer. Git ignores it.
"""
import getpass
import os
import re
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit

import live_server
from manage import use_own_python

FILE = Path(__file__).resolve().parent / ".env.live"
# Development-only commands.
NEVER = {"runserver", "test", "testserver", "seed", "makemigrations"}
CAREFUL = {"flush", "migrate", "loaddata"}
MOST_ROWS = 200


def one_link(text):
    """The first link in the text. Nothing shows while pasting, so people often paste twice."""
    found = re.search(r"postgres(?:ql)?://.+?(?=postgres(?:ql)?://|['\"\s]|$)", text)
    return found.group() if found else ""


def without_password(problem):
    """Database errors can repeat the link."""
    return re.sub(r"://[^@\s]*@", "://***@", str(problem)).strip()


def secret(prompt):
    """Ask for a secret and show a star for every character, so it is visible that a paste arrived."""
    if not sys.stdin.isatty():
        return input(prompt)
    if os.name != "nt":
        return getpass.getpass(prompt)
    import msvcrt

    print(prompt, end="", flush=True)
    typed = ""
    while True:
        c = msvcrt.getwch()
        if c in "\r\n":
            print()
            return typed
        if c == "\x03":
            raise KeyboardInterrupt
        if c in "\0\xe0":
            msvcrt.getwch()  # second half of an arrow or function key
        elif c == "\b":
            if typed:
                typed = typed[:-1]
                print("\b \b", end="", flush=True)
        elif c.isprintable():
            typed += c
            print("*", end="", flush=True)


def saved():
    values = {}
    if FILE.is_file():
        for line in FILE.read_text(encoding="utf-8-sig").splitlines():
            name, sep, value = line.partition("=")
            if sep and not name.lstrip().startswith("#"):
                values[name.strip()] = value.strip().strip("\"'")
    return values


def save(**new):
    FILE.write_text("".join(f"{k}={v}\n" for k, v in {**saved(), **new}.items()), encoding="utf-8")


def link_from(typed, old):
    """The link to use: a pasted one, or the saved one with a new password."""
    if "://" in typed:
        return one_link(typed)
    if not typed or not old:
        return old
    parts = urlsplit(old)
    return parts._replace(netloc=f"{parts.username}:{quote(typed, safe='')}@{parts.netloc.rpartition('@')[2]}").geturl()


def works(link):
    """Try the link. Returns the user and the database, or None."""
    import psycopg

    print("Connecting. A sleeping database needs a few seconds.")
    try:
        with psycopg.connect(link, connect_timeout=20) as db:
            return db.execute("SELECT current_user, current_database()").fetchone()
    except (psycopg.Error, ValueError) as problem:
        lines = without_password(problem).splitlines()
        print(f"No connection: {lines[0] if lines else 'wrong link'}")
        return None


def setup():
    """Ask until the connection works. Only a link that works is saved."""
    while True:
        old = one_link(saved().get("DATABASE_URL", ""))
        if old:
            print(f"Saved database: {urlsplit(old).path.strip('/')} at {urlsplit(old).hostname}")
            print("Press Enter to connect to it. Or paste a new link, or only a new password.")
        else:
            print("Paste the link of the live database (Neon > Connect, it starts with postgresql://).")
        print("Right-click pastes. Every character shows as a star.")
        try:
            typed = secret("Link or password: ").strip()
        except (EOFError, KeyboardInterrupt):
            sys.exit("\nStopped.")
        link = link_from(typed, old)
        if not link:
            if not typed:
                sys.exit("Stopped.")
            print("That is not a database link.\n")
            continue
        found = works(link)
        if found:
            save(DATABASE_URL=link)
            print(f"Connected as {found[0]} to {found[1]}.")
            return
        print()


def ask_key():
    print("For the server commands, paste an API key of Render. Press Enter to skip.")
    print("Create one here: https://dashboard.render.com/u/settings#api-keys")
    try:
        key = secret("Render key: ").strip()
    except (EOFError, KeyboardInterrupt):
        key = ""
    if not key:
        print("Skipped. Later: live key")
        return
    service = live_server.find_service(key)
    save(RENDER_API_KEY=key)
    print(f"Connected to the server {service['name']}.")


def connect():
    """Configure Django for the live database. Returns its name and host."""
    if not FILE.is_file():
        sys.exit("First run: python live.py setup")
    values = saved()
    values.pop("RENDER_API_KEY", None)
    os.environ.update(values)
    os.environ["DATABASE_URL"] = one_link(os.environ.get("DATABASE_URL", ""))
    parts = urlsplit(os.environ["DATABASE_URL"])
    if parts.scheme not in ("postgres", "postgresql"):
        sys.exit("There is no database link in .env.live. Run: python live.py setup")
    os.environ["DEBUG"] = "0"
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    return parts.path.strip("/"), parts.hostname


def confirm(what, word):
    print(what)
    try:
        typed = input(f"Type {word} to go on: ")
    except EOFError:
        typed = ""
    if typed.strip() != word:
        sys.exit("Stopped. Nothing was changed.")


def show(cursor):
    if not cursor.description:
        print(f"{cursor.rowcount} rows changed")
        return
    rows = cursor.fetchmany(MOST_ROWS + 1)
    table = [[c[0] for c in cursor.description]]
    table += [["" if v is None else " ".join(str(v).split())[:60] for v in row] for row in rows[:MOST_ROWS]]
    widths = [max(map(len, column)) for column in zip(*table)]
    for n, row in enumerate(table):
        print("  ".join(v.ljust(w) for v, w in zip(row, widths)).rstrip())
        if n == 0:
            print("  ".join("-" * w for w in widths))
    print(f"(the first {MOST_ROWS} rows)" if len(rows) > MOST_ROWS else f"({len(rows)} rows)")


def run_sql(sql, write=False):
    from django.db import connection, transaction

    with transaction.atomic(), connection.cursor() as cursor:
        if not write:
            cursor.execute("SET TRANSACTION READ ONLY")
        cursor.execute(sql)
        show(cursor)


def query(args, name):
    import django
    from django.db import Error

    django.setup()
    write = "--write" in args
    sql = " ".join(a for a in args if a != "--write").strip()
    if sql:
        if write:
            confirm(f"This changes the live data:\n  {sql}", name)
        try:
            run_sql(sql, write)
        except Error as problem:
            sys.exit(f"Error: {without_password(problem)}")
        return
    if write:
        sys.exit('Write the change itself too: python live.py query --write "UPDATE ..."')
    print("Reading only. End each question with Enter. Type exit to leave.")
    while True:
        try:
            sql = input("sql> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return
        if sql.lower() in ("exit", "quit", "\\q"):
            return
        if sql:
            try:
                run_sql(sql)
            except Error as problem:
                print(f"Error: {without_password(problem)}")


def main():
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help", "help"):
        print(__doc__)
        return
    if args[0] == "setup":
        setup()
        return
    if args[0] == "key":
        ask_key()
        return
    if args[0] in live_server.COMMANDS:
        key = saved().get("RENDER_API_KEY") or sys.exit("First save the API key of Render: live key")
        live_server.run(args, key)
        return
    # The command may follow global options, so check every argument.
    if NEVER & set(args) and args[0] not in ("shell", "query"):
        sys.exit("This command is only for your own computer: python manage.py ...")
    name, host = connect()
    print(f"LIVE database: {name} at {host}", file=sys.stderr)
    if args[0] == "query":
        query(args[1:], name)
        return
    from django.core.management import execute_from_command_line

    risky = CAREFUL & set(args)
    if "flush" in risky:
        confirm("This DELETES every company, person, task, message and file in the live database. It cannot be undone from here.", name)
        args = [*args, "--noinput"]
    elif risky:
        confirm("This changes the live database.", name)
    execute_from_command_line(["live.py", *args])


if __name__ == "__main__":
    use_own_python()
    main()
