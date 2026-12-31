"""Makes assets/sounds/alarm.wav: four rising bell strokes and a pause, for 24 seconds (iPhones allow 30)."""
import math
import struct
import wave
from pathlib import Path

RATE, SECONDS, ROUND = 22050, 24, 1.6
STROKES = [(0.00, 880.0), (0.17, 1108.7), (0.34, 1318.5), (0.60, 1760.0)]
out = Path(__file__).parent.parent / "assets" / "sounds" / "alarm.wav"


def level(t):
    at, loud = t % ROUND, min(1.0, 0.45 + t / 12)  # begins softer, so nobody is startled
    s = 0.0
    for start, f in STROKES:
        d = at - start
        if d >= 0:
            s += math.exp(-d * 6.5) * min(1, d * 300) * (math.sin(2 * math.pi * f * d) + 0.45 * math.sin(4 * math.pi * f * d) + 0.2 * math.sin(6.02 * math.pi * f * d))
    return math.tanh(s * 0.9) * 0.85 * loud


with wave.open(str(out), "wb") as w:
    w.setnchannels(1), w.setsampwidth(2), w.setframerate(RATE)
    w.writeframes(b"".join(struct.pack("<h", int(32767 * level(i / RATE))) for i in range(RATE * SECONDS)))
print(out, out.stat().st_size)
