#!/usr/bin/env python3
"""Assemble README GIFs from frames captured by frontend/e2e/screenshots.spec.ts.

Each argument is a manifest JSON written by the spec:
  {"out": "...gif", "scale": 0.8, "labels": ["Alice", "Bob"],
   "frames": [{"files": ["0001-a.png", "0001-b.png"], "ms": 120}, ...]}
Frames with several files are placed side by side under their labels. Needs Pillow.
"""
import json
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("make_gif.py needs Pillow: pip install pillow")

BG = (226, 232, 240)
INK = (30, 41, 59)


def font(size: int):
    for f in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def compose(base: Path, files: list[str], labels: list[str] | None) -> Image.Image:
    imgs = [Image.open(base / f).convert("RGB") for f in files]
    gap = 12 if len(imgs) > 1 else 0
    label_h = 34 if labels else 0
    w = sum(i.width for i in imgs) + gap * (len(imgs) - 1)
    h = max(i.height for i in imgs) + label_h
    canvas = Image.new("RGB", (w, h), BG)
    draw = ImageDraw.Draw(canvas)
    x = 0
    for k, im in enumerate(imgs):
        canvas.paste(im, (x, label_h))
        if labels:
            draw.text((x + 12, 7), labels[k], fill=INK, font=font(18))
        x += im.width + gap
    return canvas


def build(manifest: Path) -> None:
    m = json.loads(manifest.read_text())
    base = manifest.parent
    frames = [compose(base, f["files"], m.get("labels")) for f in m["frames"]]
    durations = [f["ms"] for f in m["frames"]]
    scale = m.get("scale", 1)
    if scale != 1:
        frames = [f.resize((round(f.width * scale), round(f.height * scale)), Image.LANCZOS) for f in frames]
    # One shared palette (sampled from several frames) avoids colour flicker between frames.
    picks = frames[:: max(1, len(frames) // 6)] + [frames[-1]]
    sheet = Image.new("RGB", (frames[0].width, frames[0].height * len(picks)))
    for k, f in enumerate(picks):
        sheet.paste(f, (0, k * f.height))
    pal = sheet.quantize(colors=192, method=Image.Quantize.MEDIANCUT)
    q = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]
    out = Path(m["out"])
    q[0].save(out, save_all=True, append_images=q[1:], duration=durations, loop=0, optimize=True)
    print(f"{out}  {len(q)} frames  {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        build(Path(arg))
