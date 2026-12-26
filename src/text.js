'use strict';
const clean = (raw) => raw
  .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '') // ANSI escape sequences
  .replace(/\r\n/g, '\n')
  .replace(/[^\n]*\r/g, ''); // progress bars redraw a line after a bare CR

const toLines = (raw) => clean(raw).split('\n');

// Limits line count and line width. Returns { text, truncated }.
// Unless verbatim is true, trailing spaces are removed and blank runs become one blank line.
function finish(input, maxLines, maxWidth = 300, verbatim = false) {
  let truncated = false;
  let lines = [...input];
  if (!verbatim) {
    lines = lines
      .map((l) => l.trimEnd())
      .filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== ''));
  }
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  if (lines.length > maxLines) {
    const head = Math.ceil(maxLines * 0.6);
    const tail = maxLines - head;
    const omitted = lines.length - maxLines;
    lines = [...lines.slice(0, head), `… ${omitted} lines omitted …`, ...lines.slice(-tail)];
    truncated = true;
  }
  lines = lines.map((l) => {
    if (l.length <= maxWidth) return l;
    truncated = true;
    return `${l.slice(0, maxWidth)}…`;
  });
  return { text: lines.join('\n'), truncated };
}
module.exports = { clean, toLines, finish };
