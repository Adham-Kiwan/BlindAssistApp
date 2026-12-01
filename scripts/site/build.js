// `make site` (P10-T02, D-093): turns the Markdown docs into offline HTML pages in docs/site/.
//
// One page per Markdown file listed in PAGES. The pages work with a double-click, from the repo folder,
// with no server and no internet: Mermaid diagrams are drawn by the copy in docs/site/vendor/, the
// stylesheet is docs/site/style.css (hand-written), and images are linked where they already are in
// the repo (../eval/img/…), so nothing is copied twice.
//
// The output is committed. It must depend only on the Markdown (no dates, no random ids), so that
// `make verify PHASE=10` can rebuild it and fail if anything changed: a doc edited without `make site`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Marked, Renderer } from 'marked';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT_DIR = 'docs/site'; // repo-relative, like every path below

// The pages, in menu order. `src` = Markdown file, `out` = page name, `blurb` = the index card text.
const PAGES = [
  { group: 'Start', src: 'README.md', out: 'index.html', title: 'Overview', blurb: 'What BlindAssist is, how to start it, results at a glance' },
  { group: 'Start', src: 'docs/DEMO.md', out: 'demo.html', title: 'Demo script', blurb: 'Checklist, the 5-minute demo, the fallback plan' },
  { group: 'Start', src: 'docs/TEAM.md', out: 'team.html', title: 'Team', blurb: 'Who built what' },
  { group: 'Services', src: 'docs/services/streaming.md', out: 'streaming.html', title: 'Streaming', blurb: 'Phone → WebRTC → MediaMTX → ffmpeg sampler → live events' },
  { group: 'Services', src: 'docs/services/vision.md', out: 'vision.html', title: 'Vision', blurb: 'Quality, repair, dedupe, OCR, YOLO, CLIP, hazard scores' },
  { group: 'Services', src: 'docs/services/database.md', out: 'database.html', title: 'Database & search', blurb: 'The multimedia table, its indexes, time/text/semantic/hybrid search' },
  { group: 'Services', src: 'docs/services/assistant.md', out: 'assistant.html', title: 'Assistant', blurb: 'Question → evidence → one AI call → guardrails' },
  { group: 'Services', src: 'docs/services/mobile.md', out: 'mobile.html', title: 'Phone app', blurb: 'Hands-free session, wake word, WHIP publisher' },
  { group: 'Services', src: 'docs/services/web.md', out: 'web.html', title: 'Dashboard', blurb: 'Live video, timeline, search, assistant, settings' },
  { group: 'Services', src: 'docs/services/site.md', out: 'site.html', title: 'This site', blurb: 'How these pages are generated' },
  { group: 'Results', src: 'docs/services/evaluation.md', out: 'evaluation.html', title: 'Evaluation method', blurb: 'Dataset, replay, metrics, hand grading' },
  { group: 'Results', src: 'docs/eval/results.md', out: 'results.html', title: 'Results', blurb: 'Search, OCR, answers, safety, speed, limits' },
  { group: 'Reference', src: 'docs/DEFENSE.md', out: 'defense.html', title: 'Instructor Q&A', blurb: 'Short answers and "explain this file" scripts' },
  { group: 'Reference', src: 'docs/DECISIONS.md', out: 'decisions.html', title: 'Decisions', blurb: 'Every design decision and its reason' },
  { group: 'Reference', src: 'docs/MOBILE_SETUP.md', out: 'mobile-setup.html', title: 'Phone setup', blurb: 'Building and signing the iPhone app' },
];

const pageBySrc = new Map(PAGES.map((p) => [p.src, p]));

/** Escape text for HTML. */
const esc = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** Heading text → anchor id, the way GitHub does it, so `file.md#some-heading` links keep working. */
function slug(html) {
  const text = html
    .replace(/<[^>]+>/g, '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

/**
 * A link or image path in a Markdown file → the path to use from docs/site/.
 * Another documented Markdown file → its page. Any other repo file → a relative path to it
 * (e.g. ../eval/img/ocr.svg). Web links and #anchors stay as they are.
 */
function rewriteHref(href, srcFile) {
  if (/^[a-z]+:/i.test(href) || href.startsWith('#')) return href;
  const [file, anchor] = href.split('#');
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(srcFile), decodeURI(file)));
  const page = pageBySrc.get(target);
  const out = page ? page.out : path.posix.relative(OUT_DIR, target);
  return anchor === undefined ? out : `${out}#${anchor}`;
}

/** Render one Markdown file. Returns the HTML body, the page title and its h2 headings (for the menu). */
function render(markdown, srcFile) {
  const headings = []; // h2 only: one menu line per section
  const usedIds = new Map();
  let title = null;
  const marked = new Marked({
    gfm: true,
    walkTokens(token) {
      if (token.type === 'link' || token.type === 'image') token.href = rewriteHref(token.href, srcFile);
    },
    renderer: {
      // Mermaid draws the diagram from the text inside <pre class="mermaid"> when the page loads.
      code({ text, lang }) {
        if (lang === 'mermaid') return `<pre class="mermaid">${esc(text)}</pre>\n`;
        return false; // anything else: marked's normal code block
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        let id = slug(inner);
        const seen = usedIds.get(id) ?? 0; // same heading twice → id, id-1, id-2 (like GitHub)
        usedIds.set(id, seen + 1);
        if (seen) id = `${id}-${seen}`;
        if (depth === 1 && title === null) title = inner.replace(/<[^>]+>/g, '');
        if (depth === 2) headings.push({ id, html: inner });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${inner}</h${depth}>\n`;
      },
      // Wide tables scroll sideways instead of squashing the page.
      table(token) {
        return `<div class="table-wrap">${Renderer.prototype.table.call(this, token)}</div>\n`;
      },
    },
  });
  const body = marked.parse(markdown);
  return { body, title, headings };
}

/** The menu on the left: every page by group, and the current page's sections under it. */
function nav(current, headings) {
  let html = '';
  for (const group of [...new Set(PAGES.map((p) => p.group))]) {
    html += `<p class="nav-group">${group}</p>\n<ul>\n`;
    for (const p of PAGES.filter((x) => x.group === group)) {
      const here = p.out === current.out;
      html += `<li><a href="${p.out}"${here ? ' aria-current="page"' : ''}>${esc(p.title)}</a>`;
      if (here && headings.length) {
        html += '\n<ul class="toc">\n';
        for (const h of headings) html += `<li><a href="#${h.id}">${h.html.replace(/<a [^>]*>|<\/a>/g, '')}</a></li>\n`;
        html += '</ul>\n';
      }
      html += '</li>\n';
    }
    html += '</ul>\n';
  }
  return html;
}

/** Cards on the index page, one per page. */
function cards() {
  const items = PAGES.filter((p) => p.out !== 'index.html')
    .map((p) => `<a class="card" href="${p.out}"><span class="card-group">${p.group}</span><strong>${esc(p.title)}</strong><span>${esc(p.blurb)}</span></a>`)
    .join('\n');
  return `<nav class="cards" aria-label="All pages">\n${items}\n</nav>\n`;
}

function page(p, { body, title, headings }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title ?? p.title)} · BlindAssist</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<!-- Generated from ${p.src} by scripts/site/build.js (make site). Edit the Markdown, not this file. -->
<a class="skip" href="#main">Skip to content</a>
<aside class="sidebar">
<a class="brand" href="index.html">BlindAssist <span>docs</span></a>
<nav aria-label="Pages">
${nav(p, headings)}</nav>
</aside>
<main id="main">
${p.out === 'index.html' ? cards() : ''}<article>
${body}</article>
<footer>Generated from <code>${p.src}</code> by <code>make site</code>.</footer>
</main>
<script src="vendor/mermaid.min.js"></script>
<script>
  // Draw the diagrams, in the dark theme when the computer is in dark mode.
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  mermaid.initialize({ startOnLoad: true, theme: dark ? 'dark' : 'default', securityLevel: 'strict' });
</script>
</body>
</html>
`;
}

function build() {
  mkdirSync(path.join(ROOT, OUT_DIR), { recursive: true });
  for (const p of PAGES) {
    const srcPath = path.join(ROOT, p.src);
    if (!existsSync(srcPath)) throw new Error(`${p.src} is listed in PAGES but does not exist`);
    const html = page(p, render(readFileSync(srcPath, 'utf8'), p.src));
    writeFileSync(path.join(ROOT, OUT_DIR, p.out), html);
    console.log(`${OUT_DIR}/${p.out}  ←  ${p.src}`);
  }
}

/**
 * Every local link and image in the pages must point at a file that exists, and a `page.html#id`
 * link at a heading that exists on that page. A doc that links to a renamed file or section
 * therefore stops `make site` (and `make verify PHASE=10`) instead of shipping a dead link.
 */
function checkLinks() {
  const dir = path.join(ROOT, OUT_DIR);
  const broken = [];
  for (const p of PAGES) {
    const html = readFileSync(path.join(dir, p.out), 'utf8');
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^[a-z]+:/i.test(url)) continue; // web links are references, not checked offline
      const [file, anchor] = url.split('#');
      const target = path.join(dir, decodeURI(file || p.out));
      if (!existsSync(target)) broken.push(`${p.out} → ${url} (no such file)`);
      else if (anchor && target.endsWith('.html') && !readFileSync(target, 'utf8').includes(`id="${anchor}"`))
        broken.push(`${p.out} → ${url} (no such section)`);
    }
  }
  if (broken.length) throw new Error(`Broken links in the site:\n  ${broken.join('\n  ')}`);
  console.log('All local links and images in docs/site point at something that exists.');
}

build();
checkLinks();
