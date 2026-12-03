"""Generate the Open Graph preview image with flat shapes and type only.

Run from the repository root:

    python scripts/make_social_image.py

The output is committed so a normal install does not need Pillow. It uses the
project mark and the name, no stock art and no gradients.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ASSETS = Path(__file__).resolve().parent.parent / "frontend" / "assets"
WIDTH, HEIGHT = 1200, 630

BACKGROUND = (247, 246, 243)
INK = (27, 29, 27)
MUTED = (90, 97, 91)
ACCENT = (14, 107, 92)
RAIL = (185, 230, 219)


def font(size: int) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Pillow older than 10
        return ImageFont.load_default()


def draw_mark(draw: ImageDraw.ImageDraw, left: int, top: int, size: int) -> None:
    scale = size / 32.0
    draw.rounded_rectangle(
        [(left, top), (left + size - 1, top + size - 1)],
        radius=int(6 * scale),
        fill=ACCENT,
    )
    rail = max(1, int(2.4 * scale))
    draw.line(
        [(left + 9 * scale, top + 8.5 * scale), (left + 15 * scale, top + 8.5 * scale)],
        fill=RAIL,
        width=rail,
    )
    draw.line(
        [(left + 9 * scale, top + 23.5 * scale), (left + 15 * scale, top + 23.5 * scale)],
        fill=RAIL,
        width=rail,
    )
    draw.line(
        [(left + 14 * scale, top + 23.5 * scale), (left + 23.5 * scale, top + 12 * scale)],
        fill=(255, 255, 255),
        width=max(2, int(3 * scale)),
    )


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    image = Image.new("RGB", (WIDTH, HEIGHT), BACKGROUND)
    draw = ImageDraw.Draw(image)

    draw_mark(draw, 96, 96, 96)
    draw.text((216, 116), "Switchyard", font=font(64), fill=INK)

    draw.text((96, 236), "One conversation.", font=font(64), fill=INK)
    draw.text((96, 316), "Every model you have.", font=font(64), fill=ACCENT)

    draw.text(
        (96, 430),
        "Chat with several AI models using your own API keys.",
        font=font(30),
        fill=MUTED,
    )
    draw.text(
        (96, 474),
        "When one runs out of tokens or goes down, the chat continues.",
        font=font(30),
        fill=MUTED,
    )

    draw.rectangle([(96, 548), (1104, 550)], fill=(228, 224, 216))
    draw.text((96, 566), "Browser only. No accounts. No server storage.", font=font(24), fill=MUTED)

    target = ASSETS / "social-preview.png"
    image.save(target, format="PNG")
    print(f"wrote {target.relative_to(ASSETS.parent.parent)} ({WIDTH}x{HEIGHT})")


if __name__ == "__main__":
    main()
