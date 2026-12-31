"""Draws the app icons. Needs Pillow:  pip install pillow  then  python scripts/make-icons.py"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

INK, SUN, WHITE = (20, 23, 26, 255), (245, 179, 1, 255), (255, 255, 255, 255)
OUT = Path(__file__).resolve().parent.parent / "assets"
BIG = 2048  # drawn large and made smaller, for smooth edges


def line(draw, points, width, color):
    draw.line(points, fill=color, width=width, joint="curve")
    r = width / 2
    for x, y in points:
        draw.ellipse((x - r, y - r, x + r, y + r), fill=color)


def mark(size, part, stem, tick, back=(0, 0, 0, 0)):
    """The G, with its bar in the second colour. `part` is how much of the picture it fills."""
    img = Image.new("RGBA", (BIG, BIG), back)
    draw = ImageDraw.Draw(img)
    scale, off = BIG * part / 40, BIG * (1 - part) / 2
    at = lambda x, y: (off + (x - 12.5) * scale, off + (y - 12) * scale)
    width = int(7 * scale)
    curve = [at(32 + 17 * math.cos(math.radians(a)), 32 + 17 * math.sin(math.radians(a))) for a in range(3, 321)]
    line(draw, curve, width, stem)
    line(draw, [at(49, 33), at(35, 33)], width, tick)
    return img.resize((size, size), Image.LANCZOS)


mark(1024, 0.56, WHITE, SUN, INK).convert("RGB").save(OUT / "icon.png")
mark(1024, 0.42, WHITE, SUN).save(OUT / "android-foreground.png")
mark(1024, 0.42, WHITE, WHITE).save(OUT / "android-mono.png")
mark(96, 0.9, WHITE, WHITE).save(OUT / "notification.png")
mark(512, 0.8, WHITE, SUN).save(OUT / "splash.png")
mark(64, 0.62, WHITE, SUN, INK).save(OUT / "favicon.png")
print("Icons written to", OUT)
