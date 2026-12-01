# Offline explainers (`docs/site/`)

> Phase 10 (P10-T02, D-093). The HTML pages in `docs/site/` are made from the Markdown docs by one script. Nothing in this folder is edited by hand except `style.css`.

## What it does (2–3 sentences)

`make site` turns the Markdown docs (README, every service doc, the results, the Q&A, the decisions, the demo script) into linked HTML pages with a menu, readable tables and drawn Mermaid diagrams. The pages open with a double-click from the repo folder and need no server and no internet, so they work in a classroom without Wi-Fi. Because they are generated, they can never say something different from the Markdown the instructor reviews.

## Where it sits (diagram)

```mermaid
flowchart LR
  MD["Markdown docs<br/>README.md, docs/services/*.md,<br/>docs/eval/results.md, DEFENSE, DECISIONS…"] --> B["scripts/site/build.js<br/>(make site)"]
  B --> H["docs/site/*.html"]
  CSS["docs/site/style.css<br/>(hand-written)"] --> H
  V["docs/site/vendor/mermaid.min.js<br/>(vendored copy)"] --> H
  IMG["images where they already are<br/>docs/eval/img, docs/services/img"] -. linked, not copied .-> H
```

## Main flow (sequence diagram)

```mermaid
sequenceDiagram
  participant Dev as make site
  participant Build as build.js
  participant Marked as marked
  participant Browser
  Dev->>Build: node scripts/site/build.js
  loop each page in PAGES
    Build->>Marked: Markdown text
    Note over Build,Marked: walkTokens rewrites links:<br/>vision.md → vision.html, img/x.svg → ../eval/img/x.svg
    Marked-->>Build: HTML (mermaid blocks kept as text, headings with ids)
    Build->>Build: wrap in the page: menu, sections, footer
  end
  Browser->>Browser: opens docs/site/index.html (file://)
  Browser->>Browser: vendor/mermaid.min.js draws every pre.mermaid as SVG
```

## File-by-file walkthrough

| File                              | Job                                        | Key idea                                                                                                                                                                                             |
| --------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/site/build.js`           | Markdown → HTML pages                      | `PAGES` lists every page (source, output name, menu group, card text). `marked` does the Markdown; three small overrides: Mermaid blocks stay as text, headings get GitHub-style ids, tables scroll. |
| `docs/site/style.css`             | Look of every page                         | Light and dark follow the computer's setting; sidebar menu with the current page's sections; one column under 900 px; a print style without the menu.                                                |
| `docs/site/vendor/mermaid.min.js` | Draws the diagrams in the browser          | A copy of Mermaid 12.4.1 (`dist/mermaid.min.js`), loaded with a plain `<script>`, so diagrams draw from `file://` with no internet.                                                                  |
| `docs/site/*.html`                | The generated pages (committed)            | Each starts with a comment naming its Markdown source. Never edit them: edit the Markdown and run `make site`.                                                                                       |
| `Makefile` → `site`               | `make site` = `node scripts/site/build.js` |                                                                                                                                                                                                      |

## Algorithms explained simply

- **Link rewriting.** A link in a Markdown file is relative to that file (`../eval/results.md` from `docs/services/`). The script joins it with the source file's folder to get a repo path (`docs/eval/results.md`). If that path is one of the pages, the link becomes the page (`results.html`); otherwise it becomes a path from `docs/site/` to the real file (`../eval/img/ocr.svg`). So images and source files are linked where they are, not copied.
- **Heading ids.** GitHub's rule: lower case, drop punctuation, spaces become `-`; a repeated heading gets `-1`, `-2`. Links such as `streaming.md#the-frame-sampler` in the docs therefore land on the right section of the page.
- **Up-to-date check.** The output depends only on the Markdown (no date, no random value). `make verify PHASE=10` runs `make site` and then `git diff --exit-code docs/site`: any difference means a doc was edited without rebuilding the site.
- **Link check.** After writing the pages, `build.js` reads every local `href`/`src` back and stops with a list if a file is missing or a `page.html#section` has no such heading. A doc that links to a renamed file or section cannot produce a site with a dead link.
- **Offline check.** `make verify PHASE=10` fails if any page has a `<script src>` or `<link href>` that starts with `http`. Web links inside the text are allowed (they are references, not needed to show the page).

## Inputs, outputs, config

- In: the Markdown files listed in `PAGES` (a missing one stops the build with its name).
- Out: one `.html` per entry in `docs/site/`.
- Library: `marked` 18.4.0 (root devDependency, exact version). Mermaid 12.4.1 is a committed file, not an npm package.

## How to run and check it

```bash
make site                     # rebuild every page (prints "docs/site/x.html ← source.md")
open docs/site/index.html     # Mac: opens in the default browser, works offline
git diff --stat docs/site     # what changed since the last commit
```

Offline check (P10 final test): every page opened from `file://` in a headless browser with the network blocked: 41/41 diagrams drawn, 0 remote requests. It found 3 diagrams that never drew anywhere: a `;` inside a sequence-diagram message ends the statement in Mermaid, so write `,` instead.

To add a page: add a line to `PAGES` in `scripts/site/build.js` and run `make site`.

## Likely instructor questions

- **Why generate the pages instead of writing them?** The Markdown is the documentation that is kept current with the code; hand-written HTML would be a second copy that drifts. One script keeps them identical, and the verify step proves it.
- **Why a vendored Mermaid instead of a CDN?** The demo room may have no internet. The 5.7 MB file is committed once and loaded locally.
- **Why `marked`?** Markdown has many edge cases (tables, nested lists, code blocks); writing a parser would be a project of its own. `marked` is a widely used, single-purpose library called once per page.
