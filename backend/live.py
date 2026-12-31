#!/usr/bin/env python
"""manage.py for the live database.

python live.py setup               save the link of the live database, once
python live.py shell               Python with all models
python live.py query               type SQL, reading only
python live.py query "SELECT ..."  one question
python live.py query --write "UPDATE ..."
python live.py createsuperuser     and every other command of manage.py
python live.py flush               deletes everything, after you type the name of the database

The link stays in backend/.env.live on this computer. Git ignores it.
"""
import getpass
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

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


def setup():
    print("Paste the link from Neon (postgresql://...). Nothing appears while you paste. Then press Enter.")
    link = one_link(getpass.getpass("Link: "))
    try:
        parts = urlsplit(link)
        good = parts.scheme in ("postgres", "postgresql") and parts.hostname and parts.path.strip("/")
    except ValueError:
        good = False
    if not good:
        sys.exit("That is not a database link. It starts with postgresql:// and ends with the name of the database.")
    FILE.write_text(f"DATABASE_URL={link}\n", encoding="utf-8")
    print(f"Saved in {FILE.name}. Try: python live.py query \"SELECT count(*) FROM core_user\"")


def connect():
    """Configure Django for the live database. Returns its name and host."""
    if not FILE.is_file():
        sys.exit("First run: python live.py setup")
    for line in FILE.read_text(encoding="utf-8-sig").splitlines():
        name, sep, value = line.partition("=")
        if sep and not name.lstrip().startswith("#"):
            os.environ[name.strip()] = value.strip().strip("\"'")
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
