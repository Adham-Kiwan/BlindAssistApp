"""P1-T02: "have I seen this frame already?" using a perceptual hash (pHash).

A normal hash (md5) changes completely if one pixel changes. A perceptual hash changes only a
little when the picture looks the same, so two frames of a still scene give nearly equal hashes.
The service keeps no state: the caller passes the hashes of the last few kept frames.
"""

import cv2
import numpy as np

DCT_SIZE = 32  # shrink to 32x32: throws away fine detail and noise, keeps the overall layout
HASH_SIDE = 8  # keep the 8x8 lowest frequencies -> 64 bits
DUPLICATE_DISTANCE = 8  # at most this many differing bits (out of 64) = same scene


def phash(image_bgr: np.ndarray) -> str:
    """64-bit perceptual hash as 16 hex characters (JSON-safe, unlike a 64-bit int in JS)."""
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (DCT_SIZE, DCT_SIZE), interpolation=cv2.INTER_AREA).astype(np.float32)

    # DCT turns the picture into "how much of each wave pattern it contains".
    # The top-left corner holds the slow, coarse patterns = the overall look of the scene.
    low_freq = cv2.dct(small)[:HASH_SIDE, :HASH_SIDE].flatten()

    # One bit per coefficient: bigger than the median or not.
    bits = low_freq > np.median(low_freq)
    value = 0
    for bit in bits:
        value = (value << 1) | int(bit)
    return f"{value:016x}"


def hamming(hash_a: str, hash_b: str) -> int:
    """Number of bits that differ between two hashes."""
    return (int(hash_a, 16) ^ int(hash_b, 16)).bit_count()


def nearest_distance(new_hash: str, recent_hashes: list[str]) -> int | None:
    """Smallest Hamming distance to any recent hash, or None when there is no history yet."""
    if not recent_hashes:
        return None
    return min(hamming(new_hash, old) for old in recent_hashes)


def is_new_scene(new_hash: str, recent_hashes: list[str]) -> bool:
    """True when the frame differs enough from every recently kept frame."""
    distance = nearest_distance(new_hash, recent_hashes)
    return distance is None or distance > DUPLICATE_DISTANCE
