"""P8-T01: "is there maybe a closed door, stairs or an obstacle ahead?" from the CLIP vector.

Zero-shot = no training. CLIP already puts pictures and sentences in the same space, so we write
a few sentences per hazard, turn them into vectors once at startup, and per frame compare the
frame's vector (already computed for search) with every sentence. That costs about 1 ms.

Neutral sentences ("an empty hallway", "a plain wall"...) compete with the hazard sentences: a
frame that looks more like a plain hallway than like a door gives the door a low share. The
shares come from a softmax, so all sentences together add up to 1 (like percentages).

This file only gives scores and a "likely" flag. Whether the phone actually speaks (confirmation,
cooldown) is decided by the API: apps/api/src/alerts/hazardAlerts.js (D-075).
"""

import numpy as np

from app.embed import Embedder

# English only: these are internal sentences for CLIP, the user never hears them.
PROMPTS: dict[str, list[str]] = {
    "closed_door": [
        "a photo of a closed door",
        "a closed door seen from up close",
        "a closed door at the end of a corridor",
    ],
    "stairs": [
        "a photo of stairs",
        "a staircase going down",
        "steps going up",
    ],
    "obstacle": [
        "an object blocking the way",
        "a chair in the middle of a corridor",
        "boxes on the floor in front of me",
    ],
    "neutral": [
        "a photo of an empty hallway",
        "a photo of a plain wall",
        "a photo of an open room",
        "a photo of a street",
        "a photo of a sign with text",
        "a photo of a table",
        "a photo of a person",
        "a photo of a plant",
    ],
}

# CLIP's own temperature: similarities (about 0.2-0.3) times 100 before the softmax.
LOGIT_SCALE = 100.0

# A kind is "likely" when its share is at least this. Set from the photos in fixtures/hazards/
# in the P8 final test (check_fixtures.py hazards prints the scores):
# - closed_door 0.9: doors seen head-on scored 1.00, but corridors with doors along the side walls
#   scored 0.70-0.72, and those must stay quiet;
# - stairs 0.5: stairs scored 0.61-1.00, everything else at most 0.02;
# - obstacle 0.35: obstacles scored 0.39-0.83, no hallway got any (the centre rule gives 0).
HAZARD_THRESHOLDS = {"closed_door": 0.9, "stairs": 0.5, "obstacle": 0.35}

# "Obstacle in the centre": a YOLO box must cross the middle third of the picture (left to right)
# and cover at least this fraction of the frame. Something small at the edge is not in the way.
CENTRE_LEFT, CENTRE_RIGHT = 1 / 3, 2 / 3
MIN_OBSTACLE_AREA = 0.08


class HazardScorer:
    def __init__(self, embedder: Embedder) -> None:
        # One row per sentence, in a fixed order; `self.kinds[i]` says which kind row i belongs to.
        self.kinds: list[str] = []
        rows = []
        for kind, sentences in PROMPTS.items():
            for sentence in sentences:
                self.kinds.append(kind)
                rows.append(embedder.embed_prompt(sentence))
        self.prompt_vectors = np.array(rows)  # shape (number of sentences, 512)

    def score(self, image_vector: list[float], objects: list[dict]) -> list[dict]:
        """[{kind, score, likely}] for closed_door, stairs, obstacle (score = share 0-1)."""
        similarities = self.prompt_vectors @ np.array(image_vector)  # cosine, vectors have length 1
        logits = LOGIT_SCALE * similarities
        shares = np.exp(logits - logits.max())  # minus the max: same result, no overflow
        shares /= shares.sum()

        results = []
        for kind in HAZARD_THRESHOLDS:
            share = float(sum(s for s, k in zip(shares, self.kinds, strict=True) if k == kind))
            if kind == "obstacle" and not something_in_the_centre(objects):
                share = 0.0
            results.append(
                {"kind": kind, "score": round(share, 3), "likely": share >= HAZARD_THRESHOLDS[kind]}
            )
        return results


def something_in_the_centre(objects: list[dict]) -> bool:
    """True when a detected object crosses the middle third and is big enough to be in the way."""
    for obj in objects:
        x1, y1, x2, y2 = obj["bbox"]  # fractions 0-1
        crosses_middle = x1 < CENTRE_RIGHT and x2 > CENTRE_LEFT
        if crosses_middle and (x2 - x1) * (y2 - y1) >= MIN_OBSTACLE_AREA:
            return True
    return False
