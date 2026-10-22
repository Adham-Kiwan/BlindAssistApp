"""P1-T08: analyze one image from the terminal, without starting the web server.

python -m app.cli analyze fixtures/sharp_text_fr.jpg
python -m app.cli analyze fixtures/duplicate.jpg --recent-hash <hash printed by an earlier run>
"""

import argparse
import json
import sys

import cv2

from app.detect import Detector
from app.embed import Embedder
from app.pipeline import Pipeline


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    analyze = commands.add_parser("analyze", help="print the analysis of one image as JSON")
    analyze.add_argument("image")
    analyze.add_argument(
        "--recent-hash",
        action="append",
        default=[],
        help="hash of a recently kept frame (repeatable)",
    )
    analyze.add_argument(
        "--with-embedding", action="store_true", help="print all 512 embedding numbers"
    )
    args = parser.parse_args()

    frame = cv2.imread(args.image)
    if frame is None:
        print(f"cannot read image: {args.image}", file=sys.stderr)
        return 1

    embedder = Embedder()
    result = Pipeline(Detector(), embedder).analyze(frame, args.recent_hash).model_dump()
    if result["embedding"] and not args.with_embedding:
        result["embedding"] = f"<{len(result['embedding'])} numbers, use --with-embedding to print>"
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
