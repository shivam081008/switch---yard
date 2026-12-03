"""Generate the PNG icons from the same geometry as the SVG mark.

Run from the repository root:

    python scripts/make_favicons.py

The generated files are committed, so a normal install does not need Pillow.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

ASSETS = Path(__file__).resolve().parent.parent / "frontend" / "assets"

BACKGROUND = (14, 107, 92)
RAIL = (185, 230, 219)
BLADE = (255, 255, 255)


def _rail_points(start: tuple[float, float], control: tuple[float, float], end: tuple[float, float], scale: float) -> list[tuple[float, float]]:
    """Sample a quadratic rail curve (straight down, then diverging)."""
    points = []
    for step in range(17):
        t = step / 16
        x = (1 - t) ** 2 * start[0] + 2 * (1 - t) * t * control[0] + t**2 * end[0]
        y = (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * control[1] + t**2 * end[1]
        points.append((x * scale, y * scale))
    return points


def draw_mark(size: int) -> Image.Image:
    """Draw the switchyard mark: two rails diverging at a switch blade."""
    scale = size / 32.0
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    radius = max(1, int(round(6 * scale)))
    draw.rounded_rectangle([(0, 0), (size - 1, size - 1)], radius=radius, fill=BACKGROUND)

    rail_width = max(1, int(round(2.4 * scale)))
    draw.line(
        _rail_points((10.5, 5.5), (10.5, 21), (6, 25.5), scale),
        fill=RAIL,
        width=rail_width,
        joint="curve",
    )
    draw.line(
        _rail_points((21.5, 5.5), (21.5, 21), (26, 25.5), scale),
        fill=RAIL,
        width=rail_width,
        joint="curve",
    )

    blade_width = max(2, int(round(3 * scale)))
    draw.line(
        [(12 * scale, 21 * scale), (19 * scale, 14 * scale)],
        fill=BLADE,
        width=blade_width,
    )
    dot = 2 * scale
    for centre in ((12 * scale, 21 * scale), (19 * scale, 14 * scale)):
        draw.ellipse(
            [
                (centre[0] - dot, centre[1] - dot),
                (centre[0] + dot, centre[1] + dot),
            ],
            fill=BLADE,
        )
    return image


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    for name, size in (("favicon-32.png", 32), ("apple-touch-icon.png", 180)):
        image = draw_mark(size)
        target = ASSETS / name
        image.save(target, format="PNG")
        print(f"wrote {target.relative_to(ASSETS.parent.parent)} ({size}x{size})")

    # A plain 32 bit icon is not needed, but a 64 pixel copy keeps high density
    # screens sharp when the browser asks for the larger size.
    large = draw_mark(64)
    large.save(ASSETS / "favicon-64.png", format="PNG")
    print("wrote frontend/assets/favicon-64.png (64x64)")

    # PWA icons. The maskable copy keeps the mark inside the safe circle.
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512)):
        draw_mark(size).save(ASSETS / name, format="PNG")
        print(f"wrote frontend/assets/{name} ({size}x{size})")
    maskable = Image.new("RGB", (512, 512), BACKGROUND)
    inner = draw_mark(320)
    maskable.paste(inner, (96, 96), inner)
    maskable.save(ASSETS / "icon-maskable-512.png", format="PNG")
    print("wrote frontend/assets/icon-maskable-512.png (512x512)")


if __name__ == "__main__":
    main()
