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


def _rail_points(
    draw: ImageDraw.ImageDraw,
    left: int,
    top: int,
    start: tuple[float, float],
    control: tuple[float, float],
    end: tuple[float, float],
    scale: float,
    width: int,
) -> None:
    """Sample a quadratic rail curve (straight down, then diverging)."""
    points = []
    for step in range(17):
        t = step / 16
        x = (1 - t) ** 2 * start[0] + 2 * (1 - t) * t * control[0] + t**2 * end[0]
        y = (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * control[1] + t**2 * end[1]
        points.append((left + x * scale, top + y * scale))
    draw.line(points, fill=RAIL, width=width, joint="curve")


def draw_mark(draw: ImageDraw.ImageDraw, left: int, top: int, size: int) -> None:
    scale = size / 32.0
    draw.rounded_rectangle(
        [(left, top), (left + size - 1, top + size - 1)],
        radius=int(6 * scale),
        fill=ACCENT,
    )
    rail = max(1, int(2.4 * scale))
    _rail_points(draw, left, top, (10.5, 5.5), (10.5, 21), (6, 25.5), scale, rail)
    _rail_points(draw, left, top, (21.5, 5.5), (21.5, 21), (26, 25.5), scale, rail)
    draw.line(
        [(left + 12 * scale, top + 21 * scale), (left + 19 * scale, top + 14 * scale)],
        fill=(255, 255, 255),
        width=max(2, int(3 * scale)),
    )
    dot = 2 * scale
    for centre in ((12 * scale, 21 * scale), (19 * scale, 14 * scale)):
        draw.ellipse(
            [
                (left + centre[0] - dot, top + centre[1] - dot),
                (left + centre[0] + dot, top + centre[1] + dot),
            ],
            fill=(255, 255, 255),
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
