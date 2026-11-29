"""P8-T04: how wrong is the OCR text? Character error rate (CER), also used by Phase 9.

CER = (letters to insert + delete + change to turn the OCR text into the right text) / length of
the right text. 0 = perfect, 1 = as many mistakes as there are letters (it can go above 1 when OCR
invents extra text). The "letters to change" number is the Levenshtein distance.
"""

import unicodedata


def normalise(text: str) -> str:
    """Upper case, accents removed, spaces collapsed: 'Sécours  à' and 'SECOURS A' count as equal.

    Accents are not what we measure here (Tesseract's French accents are a separate topic), and
    the signs are upper case anyway.
    """
    decomposed = unicodedata.normalize("NFD", text.upper())
    plain = "".join(c for c in decomposed if unicodedata.category(c) != "Mn")
    return " ".join(plain.split())


def levenshtein(a: str, b: str) -> int:
    """Fewest single-letter inserts, deletes or changes that turn `a` into `b`.

    Classic dynamic programming, one row at a time: previous[j] = distance between the first i-1
    letters of `a` and the first j letters of `b`.
    """
    previous = list(range(len(b) + 1))
    for i, letter_a in enumerate(a, start=1):
        current = [i]
        for j, letter_b in enumerate(b, start=1):
            change = previous[j - 1] + (letter_a != letter_b)
            current.append(min(previous[j] + 1, current[j - 1] + 1, change))
        previous = current
    return previous[-1]


def character_error_rate(ocr_text: str, reference: str) -> float:
    ocr, right = normalise(ocr_text), normalise(reference)
    return round(levenshtein(ocr, right) / max(len(right), 1), 3)
