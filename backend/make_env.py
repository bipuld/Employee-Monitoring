"""Create backend/.env from .env.example with a random secret key. Keeps an existing file."""
import secrets
from pathlib import Path

here = Path(__file__).resolve().parent
env = here / ".env"
if env.exists():
    print("backend/.env is there already")
else:
    text = (here / ".env.example").read_text(encoding="utf-8")
    env.write_text(text.replace("SECRET_KEY=\n", f"SECRET_KEY={secrets.token_urlsafe(50)}\n", 1), encoding="utf-8")
    print("Wrote backend/.env")
