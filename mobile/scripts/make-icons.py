"""Draws the app icons. Needs Pillow:  pip install pillow  then  python scripts/make-icons.py"""
from pathlib import Path

from PIL import Image, ImageDraw

BLUE, WHITE = (47, 107, 255, 255), (255, 255, 255, 255)
OUT = Path(__file__).resolve().parent.parent / "assets"
BIG = 2048  # drawn large and made smaller, for smooth edges


def line(draw, points, width, color):
    draw.line(points, fill=color, width=width, joint="curve")
    r = width / 2
    for x, y in points:
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)


def mark(size, part, front, back=(0, 0, 0, 0)):
    """A person who has done it: a head over a tick. `part` is how much of the picture it fills."""
    img = Image.new("RGBA", (BIG, BIG), back)
    draw = ImageDraw.Draw(img)
    scale, off = BIG * part / 44, BIG * (1 - part) / 2
    at = lambda x, y: (off + (x - 10.5) * scale, off + (y - 11) * scale)
    draw.ellipse((*at(20.5, 11.5), *at(35.5, 26.5)), fill=front)
    line(draw, [at(15, 38), at(27.5, 50.5), at(50, 28)], int(8 * scale), front)
    return img.resize((size, size), Image.LANCZOS)


mark(1024, 0.62, WHITE, BLUE).convert("RGB").save(OUT / "icon.png")
mark(1024, 0.42, WHITE).save(OUT / "android-foreground.png")
mark(1024, 0.42, WHITE).save(OUT / "android-mono.png")
mark(96, 0.9, WHITE).save(OUT / "notification.png")
mark(512, 0.8, WHITE).save(OUT / "splash.png")
mark(64, 0.68, WHITE, BLUE).save(OUT / "favicon.png")
print("Icons written to", OUT)
