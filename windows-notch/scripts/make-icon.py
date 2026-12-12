"""Exporta os ícones do aplicativo a partir da arte original. Use bun run icon."""
from pathlib import Path

from PIL import Image

app = Path(__file__).resolve().parents[1]
assets = app / "assets"
source = app.parent / "docs" / "brand" / "ai-quota-notch.png"

with Image.open(source) as icon:
    assert icon.width == icon.height and icon.width >= 512 and icon.mode == "RGBA"
    for filename, size in [("icon.png", 512), ("tray-linux.png", 64)]:
        icon.resize((size, size), Image.Resampling.LANCZOS).save(assets / filename)
    icon.save(assets / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
