"""P1-T06: turn pictures and sentences into 512-number vectors that can be compared.

CLIP puts images and text in the same space: a photo of a flower and the words "a flower" end up
close together. The English CLIP text encoder only knows English, so for text we use the
multilingual student of the same model: "une fleur" lands next to "a flower" and the flower photo.
Vectors are normalized to length 1, so "cosine similarity" is just a dot product.
"""

import cv2
import numpy as np
from PIL import Image
from sentence_transformers import SentenceTransformer

IMAGE_MODEL = "clip-ViT-B-32"
TEXT_MODEL = "sentence-transformers/clip-ViT-B-32-multilingual-v1"


class Embedder:
    def __init__(self) -> None:
        self.image_model = SentenceTransformer(IMAGE_MODEL, device="cpu")
        self.text_model = SentenceTransformer(TEXT_MODEL, device="cpu")

    def embed_image(self, image_bgr: np.ndarray) -> list[float]:
        picture = Image.fromarray(cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB))
        vector = self.image_model.encode(picture, normalize_embeddings=True)
        return [round(float(v), 6) for v in vector]

    def embed_prompt(self, text: str) -> list[float]:
        """English-only text vector from the image model's own text encoder (P8-T01 hazards).

        The original CLIP text encoder is trained together with the image encoder, so it is the
        better choice for zero-shot labels; the multilingual one is for users' questions.
        """
        vector = self.image_model.encode(text, normalize_embeddings=True)
        return [round(float(v), 6) for v in vector]

    def embed_text(self, text: str) -> list[float]:
        vector = self.text_model.encode(text, normalize_embeddings=True)
        return [round(float(v), 6) for v in vector]
