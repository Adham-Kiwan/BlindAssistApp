// Tiny hand-written SVG charts for docs/eval/results.md (P9-T10). No chart library: an SVG is just
// text with rectangles and labels, and GitHub / VS Code show it inside the Markdown.
//   barChart     one horizontal bar per row (a percentage or a time), with its value written next to it
//   stackedBar   one bar split into coloured parts (for example correct / partial / wrong), with a legend

const FONT = 'font-family="system-ui, -apple-system, Segoe UI, sans-serif"';
const LABEL_W = 230; // room for the row names on the left
const BAR_W = 360; // the longest possible bar
const ROW_H = 28;

/** Make text safe inside SVG. */
const esc = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

/**
 * @param {{ title: string, max: number, format: (v: number) => string,
 *           bars: { label: string, value: number | null, color?: string }[] }} chart
 * @returns {string} the SVG document
 */
export function barChart({ title, max, format, bars }) {
  const height = 40 + bars.length * ROW_H + 10;
  const width = LABEL_W + BAR_W + 90;
  const rows = bars.map((bar, i) => {
    const y = 40 + i * ROW_H;
    const length = bar.value === null ? 0 : Math.max(2, (Math.min(bar.value, max) / max) * BAR_W);
    const text = bar.value === null ? 'not measured' : format(bar.value);
    return `<text x="${LABEL_W - 8}" y="${y + 15}" text-anchor="end" font-size="13" fill="#333">${esc(bar.label)}</text>
<rect x="${LABEL_W}" y="${y + 3}" width="${length}" height="18" rx="3" fill="${bar.color ?? '#3b6fd8'}"/>
<text x="${LABEL_W + length + 6}" y="${y + 16}" font-size="13" fill="#333">${esc(text)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ${FONT}>
<rect width="100%" height="100%" fill="#fff"/>
<text x="12" y="24" font-size="15" font-weight="bold" fill="#222">${esc(title)}</text>
${rows.join('\n')}
</svg>
`;
}

/**
 * @param {{ title: string, segments: { label: string, value: number, color: string }[] }} chart
 * @returns {string} the SVG document
 */
export function stackedBar({ title, segments }) {
  const total = segments.reduce((sum, s) => sum + s.value, 0) || 1;
  const width = LABEL_W + BAR_W + 90;
  let x = 12;
  const full = width - 24;
  const parts = segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const w = (s.value / total) * full;
      const part = `<rect x="${x}" y="40" width="${w}" height="26" fill="${s.color}"/>
${w > 28 ? `<text x="${x + w / 2}" y="58" text-anchor="middle" font-size="13" fill="#fff">${s.value}</text>` : ''}`;
      x += w;
      return part;
    });
  const legend = segments.map(
    (s, i) => `<rect x="${12 + i * 150}" y="80" width="12" height="12" fill="${s.color}"/>
<text x="${30 + i * 150}" y="91" font-size="12" fill="#333">${esc(s.label)} (${s.value})</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="104" viewBox="0 0 ${width} 104" ${FONT}>
<rect width="100%" height="100%" fill="#fff"/>
<text x="12" y="24" font-size="15" font-weight="bold" fill="#222">${esc(title)}</text>
${parts.join('\n')}
${legend.join('\n')}
</svg>
`;
}

/** The colours used for grades everywhere in the report. */
export const GRADE_COLORS = {
  correct: '#2e8b57',
  partial: '#e0a020',
  wrong: '#c0392b',
  'honest-unsure': '#7f8c8d',
};
