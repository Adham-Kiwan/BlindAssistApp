"""Generates the synthetic test images in fixtures/ (inside the container: python make_fixtures.py).

Why synthetic: we need frames whose "right answer" we know exactly (this one is blurry, that one
is a duplicate, this sign says SORTIE). The generated files are committed, so you only re-run
this script if you change the scenes. Real phone footage comes in Phase 9 (evaluation).
"""

from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).parent / "fixtures"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
WIDTH, HEIGHT = 640, 480


def make_scene(
    seed: int,
    wall: tuple[int, int, int],
    sign: tuple[int, int, int],
    lines: list[str],
    sign_box: tuple[int, int, int, int],
) -> np.ndarray:
    """A wall with some clutter (rectangles) and one coloured sign with white text. Returns BGR."""
    rng = np.random.RandomState(seed)
    image = Image.new("RGB", (WIDTH, HEIGHT), wall)
    draw = ImageDraw.Draw(image)
    for _ in range(
        14
    ):  # clutter gives the frame texture so sharpness/hash behave like a real scene
        x, y = rng.randint(0, WIDTH - 80), rng.randint(0, HEIGHT - 80)
        w, h = rng.randint(30, 160), rng.randint(20, 120)
        shade = tuple(int(c * rng.uniform(0.6, 1.1)) % 256 for c in wall)
        draw.rectangle((x, y, x + w, y + h), fill=shade)
    x0, y0, x1, y1 = sign_box
    draw.rectangle(sign_box, fill=sign)
    font = ImageFont.truetype(FONT, 56)
    line_height = (y1 - y0) // len(lines)
    for i, text in enumerate(lines):
        draw.text((x0 + 20, y0 + i * line_height + 12), text, font=font, fill=(255, 255, 255))
    return cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR)


def save(name: str, image: np.ndarray, quality: int = 92) -> None:
    cv2.imwrite(str(OUT / name), image, [cv2.IMWRITE_JPEG_QUALITY, quality])
    print("wrote", name)


def main() -> None:
    OUT.mkdir(exist_ok=True)
    en = make_scene(1, (170, 175, 165), (30, 110, 40), ["EXIT", "PUSH TO OPEN"], (40, 60, 600, 260))
    fr = make_scene(
        2, (120, 130, 150), (150, 40, 40), ["SORTIE DE", "SECOURS à é"], (60, 220, 620, 440)
    )
    save("sharp_text_en.jpg", en)
    save("sharp_text_fr.jpg", fr)

    save("blurry.jpg", cv2.GaussianBlur(en, (0, 0), 7))  # hopeless blur: not recoverable
    save("mild_blur.jpg", cv2.GaussianBlur(en, (0, 0), 1.0))  # slight blur: unsharp mask can help
    save("dark.jpg", (en.astype(np.float32) * 0.2).astype(np.uint8))  # dark but recoverable
    save("very_dark.jpg", (en.astype(np.float32) * 0.03).astype(np.uint8))  # almost black: give up

    rng = np.random.RandomState(7)
    noisy = np.clip(en.astype(np.float32) + rng.normal(0, 3, en.shape), 0, 255).astype(np.uint8)
    save("duplicate.jpg", noisy, quality=60)  # same scene, sensor noise + stronger JPEG


if __name__ == "__main__":
    main()
