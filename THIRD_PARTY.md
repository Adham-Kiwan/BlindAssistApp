# Third-party software, models and pictures

BlindAssist is licensed under the GNU Affero General Public License v3.0 ([LICENSE](LICENSE)). The vision service uses Ultralytics YOLO, which has that license, so the whole project uses it too. The parts below belong to their authors and keep their own licenses.

## Included in this repository

| What                               | Where                                                                  | Author and license                                                                                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mermaid                            | `docs/site/vendor/mermaid.min.js`                                      | Knut Sveidqvist, MIT (text below)                                                                                                                       |
| Expo app template                  | `apps/mobile/`                                                         | 650 Industries, MIT ([license](apps/mobile/LICENSE))                                                                                                    |
| Atkinson Hyperlegible fonts        | inside `docs/presentation/BlindAssist.html`                            | Braille Institute of America, SIL Open Font License 1.1                                                                                                 |
| Doors, stairs, hallways, obstacles | `services/vision/fixtures/hazards/`, and the screenshot in `docs/img/` | Wikimedia Commons, public domain or CC0 ([credits](services/vision/fixtures/hazards/SOURCES.md))                                                        |
| `bus.jpg`                          | `services/vision/fixtures/`                                            | Ultralytics sample image, AGPL-3.0                                                                                                                      |
| `china.jpg`                        | `services/vision/fixtures/`                                            | [danielbuechele](https://www.flickr.com/photos/danielbuechele/6061409035/), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), via scikit-learn |
| `flower.jpg`                       | `services/vision/fixtures/`                                            | [vultilion](https://www.flickr.com/photos/vultilion/6056698931/), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), via scikit-learn           |

All other pictures are drawn by scripts in this repository.

## Downloaded when you build or run it

| What                                                | License                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------- |
| Ultralytics and the YOLOv8 nano weights             | AGPL-3.0                                                             |
| Multilingual CLIP (`clip-ViT-B-32-multilingual-v1`) | Apache-2.0                                                           |
| Tesseract OCR, OpenCV                               | Apache-2.0                                                           |
| MediaMTX                                            | MIT                                                                  |
| PostgreSQL, pgvector                                | PostgreSQL License                                                   |
| ffmpeg                                              | LGPL / GPL                                                           |
| npm packages                                        | Mostly MIT, ISC, BSD and Apache-2.0; `sharp` uses libvips (LGPL-3.0) |

## Mermaid license

```text
The MIT License (MIT)

Copyright (c) 2014 - 2022 Knut Sveidqvist

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
