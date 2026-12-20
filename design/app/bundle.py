"""Writes the app as one file that opens anywhere, phone included: python3 -I design/app/bundle.py"""
import base64
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONT = HERE.parent / "mockups" / "fonts" / "mona-sans.woff2"


def data(path, kind):
    return f"data:{kind};base64,{base64.b64encode(path.read_bytes()).decode()}"


def read(name):
    return (HERE / name).resolve().read_text()


page = read("index.html")
page = re.sub(r'<link rel="stylesheet" href="([^"]+)">', lambda m: f"<style>{read(m.group(1))}</style>", page)
page = re.sub(r'<script src="([^"]+)"></script>', lambda m: f"<script>{read(m.group(1))}</script>", page)
page = page.replace("../mockups/fonts/mona-sans.woff2", data(FONT, "font/woff2"))
page = page.replace('href="icon.svg"', f'href="{data(HERE / "icon.svg", "image/svg+xml")}"')
logos = {name: data(HERE / "logos" / f"{name}.svg", "image/svg+xml") for name in ("bitcoin", "ethereum", "xrp", "solana", "stellar")}
page = page.replace("logos/${LOGOS[market]}.svg", "${LOGO_DATA[LOGOS[market]]}")
page = page.replace("<body>", f"<body><script>const LOGO_DATA = {logos!r};</script>", 1)
target = HERE / "nova.html"
target.write_text(page)
print(target, target.stat().st_size // 1024, "KB")
