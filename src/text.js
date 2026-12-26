'use strict';
const clean = (raw) => raw
  .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '') // ANSI escape sequences
  .replace(/\r\n/g, '\n')
  .replace(/[^\n]*\r/g, ''); // progress bars redraw a line after a bare CR

const toLines = (raw) => clean(raw).split('\n');

// Renders the lines whose keep flag is true. Each hidden run becomes one marker with its line numbers.
// full holds every line, so that "ktk show <id> <from>-<to>" can print a hidden range later.
function clip(full, keep, maxWidth) {
  const out = [];
  const hidden = [];
  let cut = false; // a long line was shortened
  for (let i = 0; i < full.length; i++) {
    if (keep[i]) {
      if (full[i].length > maxWidth) cut = true;
      out.push(full[i].length > maxWidth ? `${full[i].slice(0, maxWidth)}…` : full[i]);
      continue;
    }
    const from = i + 1;
    while (i + 1 < full.length && !keep[i + 1]) i++;
    hidden.push([from, i + 1]);
    out.push(`… lines ${from}-${i + 1} hidden …`);
  }
  return { text: out.join('\n'), truncated: cut || hidden.length > 0, full, hidden };
}

// Turns off keep flags so that at most max lines stay: 60% from the start and 40% from the end.
function limit(keep, max, headOnly = false) {
  const kept = keep.flatMap((k, i) => (k ? [i] : []));
  if (kept.length <= max) return keep;
  const head = headOnly ? max : Math.ceil(max * 0.6);
  const drop = new Set(kept.slice(head, kept.length - (max - head)));
  return keep.map((k, i) => k && !drop.has(i));
}

// Limits line count and line width.
// Unless verbatim is true, trailing spaces are removed and blank runs become one blank line.
function finish(input, maxLines, maxWidth = 300, verbatim = false) {
  let lines = [...input];
  if (!verbatim) {
    lines = lines
      .map((l) => l.trimEnd())
      .filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== ''));
  }
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return clip(lines, limit(lines.map(() => true), maxLines), maxWidth);
}
module.exports = { clean, toLines, clip, limit, finish };
