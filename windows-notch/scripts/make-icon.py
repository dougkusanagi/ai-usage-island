"""Gera assets/icon.png, assets/icon.ico e assets/tray-linux.png (dois anéis de uso).
Uso: uv run --with pillow scripts/make-icon.py"""
from math import cos, sin, radians
from pathlib import Path
from PIL import Image, ImageDraw

S = 1024
out = Path(__file__).resolve().parent.parent / 'assets'

def rings(track):
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for cx, pct, color in ((290, .62, (48, 209, 88, 255)), (734, .30, (255, 179, 64, 255))):
        box = (cx - 215, 512 - 215, cx + 215, 512 + 215)
        d.arc(box, 0, 360, fill=track, width=110)
        d.arc(box, -90, -90 + 360 * pct, fill=color, width=110)
    return img

# Base em degradê e dois medidores concêntricos com pontas arredondadas.

app = Image.new('RGBA', (S, S))
mask = Image.new('L', app.size)
ImageDraw.Draw(mask).rounded_rectangle((48, 48, 975, 975), 224, fill=255)
draw = ImageDraw.Draw(app)
for y in range(S):
    t = y / S
    draw.line((0, y, S, y), fill=tuple(round(a + (b - a) * t)
              for a, b in zip((49, 62, 91), (10, 13, 27))))
app.putalpha(mask)
draw.rounded_rectangle((49, 49, 974, 974), 224, outline='#53617b', width=8)
for radius, end, colors in [(356, 165, ('#31c9cb', '#62ff9c')), (204, 64, ('#ff8555', '#ffda64'))]:
    box = (512-radius, 512-radius, 512+radius, 512+radius)
    draw.ellipse(box, outline='#414d66', width=100)
    start, finish = (bytes.fromhex(c[1:]) for c in colors)
    for angle in range(-90, end+1):
        t = (angle+90) / (end+90)
        color = tuple(round(a + (b-a)*t) for a, b in zip(start, finish))
        x = 512 + (radius-50)*cos(radians(angle))
        y = 512 + (radius-50)*sin(radians(angle))
        draw.ellipse((x-50, y-50, x+50, y+50), fill=color)
app.resize((256, 256), Image.LANCZOS).save(out / 'icon.png')
app.save(out / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
# Bandeja do Linux: trilha clara, legível na barra escura do GNOME.
rings((235, 235, 240, 110)).resize((64, 64), Image.LANCZOS).save(out / 'tray-linux.png')
