#!/usr/bin/env python
"""Django's command-line utility for administrative tasks."""

import os
import subprocess
import sys
from pathlib import Path


def use_own_python():
    """`python manage.py ...` also works when nobody has activated the virtual environment."""
    venv = Path(__file__).resolve().parent / "venv"
    python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if sys.prefix != sys.base_prefix or not python.is_file() or os.environ.get("SMS_OWN_PYTHON"):
        return
    print(f"Using {python}", file=sys.stderr)
    run = subprocess.Popen([str(python), *sys.argv], env={**os.environ, "SMS_OWN_PYTHON": "1"})
    while True:
        try:
            sys.exit(run.wait())
        except KeyboardInterrupt:
            pass  # Ctrl+C reaches the server too, which then stops by itself


def main():
    """Run administrative tasks."""
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError(
            "Couldn't import Django. Are you sure it's installed and "
            "available on your PYTHONPATH environment variable? Did you "
            "forget to activate a virtual environment?"
        ) from exc
    execute_from_command_line(sys.argv)


if __name__ == "__main__":
    use_own_python()
    main()
