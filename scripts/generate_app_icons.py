from __future__ import annotations

import argparse
import os
from pathlib import Path

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MASTER = ROOT / "assets" / "branding" / "sudoku-logo-master.png"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
BACKGROUND = (222, 215, 203, 255)  # Warm ivory/taupe matching the logo.

LEGACY_SIZES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

FOREGROUND_SIZES = {
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}

ADAPTIVE_ART_SCALE = 0.78


def atomic_save(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    image.save(temporary, format="PNG", optimize=True)
    os.replace(temporary, path)


def resize(image: Image.Image, size: int) -> Image.Image:
    return image.resize((size, size), Image.Resampling.LANCZOS)


def composite_icon(master: Image.Image, size: int) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), BACKGROUND)
    canvas.alpha_composite(resize(master, size))
    return canvas


def round_icon(master: Image.Image, size: int) -> Image.Image:
    icon = composite_icon(master, size)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    icon.putalpha(mask)
    return icon


def maskable_icon(master: Image.Image, size: int) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), BACKGROUND)
    art_size = round(size * 0.75)
    art = resize(master, art_size)
    offset = (size - art_size) // 2
    canvas.alpha_composite(art, (offset, offset))
    return canvas


def adaptive_foreground(master: Image.Image, size: int) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    art_size = round(size * ADAPTIVE_ART_SCALE)
    art = resize(master, art_size)
    offset = (size - art_size) // 2
    canvas.alpha_composite(art, (offset, offset))
    return canvas


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Android and web Sudoku icons")
    parser.add_argument("--master", type=Path, default=DEFAULT_MASTER)
    parser.add_argument(
        "--normalize-master",
        action="store_true",
        help="Explicitly resize and overwrite the --master image to 1024x1024 RGBA",
    )
    args = parser.parse_args()

    with Image.open(args.master) as source:
        master = source.convert("RGBA")

    # Never overwrite the user's source master file unless explicitly requested.
    working_master = resize(master, 1024)
    if args.normalize_master:
        atomic_save(working_master, args.master)
    master = working_master

    for density, size in LEGACY_SIZES.items():
        directory = ANDROID_RES / f"mipmap-{density}"
        atomic_save(composite_icon(master, size), directory / "ic_launcher.png")
        atomic_save(round_icon(master, size), directory / "ic_launcher_round.png")

    for density, size in FOREGROUND_SIZES.items():
        directory = ANDROID_RES / f"mipmap-{density}"
        atomic_save(adaptive_foreground(master, size), directory / "ic_launcher_foreground.png")

    public = ROOT / "public"
    atomic_save(composite_icon(master, 512), public / "pwa-512x512.png")
    atomic_save(composite_icon(master, 192), public / "pwa-192x192.png")
    atomic_save(maskable_icon(master, 512), public / "pwa-maskable-512x512.png")
    atomic_save(maskable_icon(master, 192), public / "pwa-maskable-192x192.png")
    atomic_save(composite_icon(master, 180), public / "apple-touch-icon.png")
    atomic_save(composite_icon(master, 32), public / "favicon-32x32.png")
    atomic_save(composite_icon(master, 16), public / "favicon-16x16.png")

    print("Generated Android legacy icons: 48, 72, 96, 144, 192 px")
    print("Generated Android adaptive foregrounds: 108, 162, 216, 324, 432 px")
    print("Generated PWA and web icons: 512px, 192px (any & maskable), apple-touch-icon 180px, and favicons")


if __name__ == "__main__":
    main()
