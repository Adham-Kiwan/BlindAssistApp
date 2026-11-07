# Pinned by digest: when the `python:3.12-slim` tag moved upstream, the whole ~25 min build re-ran.
FROM python:3.12-slim@sha256:4840d514c583a4d3d8cad3940e68dee6f0f6f3635c12fcd0a3d74c21a5b93a54
WORKDIR /srv

# Tesseract does the OCR (English + French); DejaVu gives the fixture generator accented letters.
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-fra fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# CPU-only torch first: it is the biggest download, so keep it in its own cached layer.
RUN pip install --no-cache-dir torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# ultralytics also installs the full `opencv-python` (not headless), which needs these system libraries.
# Kept as its own late layer so the big pip layers above stay cached.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY app app
COPY fixtures fixtures
COPY check_fixtures.py make_fixtures.py ./

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
