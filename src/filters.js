'use strict';
const { toLines, finish } = require('./text');

const FRAMEWORK = /^\s*at (org\.junit|org\.apache\.maven|org\.gradle|java\.base\/|java\.lang\.reflect|jdk\.internal|sun\.reflect|org\.springframework\.(test|cglib|aop)|org\.mockito\.internal)/;
const NOISE_DIRS = ['node_modules', '.git', 'target', 'build', 'dist', '.gradle', '.angular', '__pycache__', '.venv'];
const LIFECYCLE = /^(clean|validate|compile|test-compile|test|integration-test|package|verify|install|deploy)$/;

const DROP = {
  npm: { max: 150, patterns: [
    /^\s*$/, /^> /, /^npm (warn|WARN) deprecated/, /looking for funding|`npm fund`/, /^npm (http|timing|sill|verb)/,
  ] },
  ngBuild: { max: 120, patterns: [
    /^\s*$/, /^[\u2801-\u28FF]/, /^\s*(Initial|Lazy) (chunk files|total)/, /\.(js|css)\s+\|/, /^\s*\|/,
    /- Generating|Building\.\.\./, /^> /,
  ] },
  jsTest: { max: 150, patterns: [
    /^\s*$/, /^> /, /^\s*[✓✔√]/, /^\s*PASS\s/, /(INFO|DEBUG) \[/, /^\s*at .*node_modules/,
  ] },
  lint: { max: 150, patterns: [/^\s*$/, /^> /] },
  pytest: { max: 150, patterns: [
    /^(platform |cachedir:|rootdir:|configfile:|plugins:|collecting |collected )/,
    /^[\w/\\.-]+\.py [.sx]+\s*(\[\s*\d+%\])?$/, / PASSED(\s|$)/,
  ] },
  pip: { max: 80, patterns: [
    /^\s*$/, /Requirement already satisfied/, /^\s*(Downloading|Using cached|Collecting|Obtaining)/, /━/,
  ] },
  ls: { max: 120, patterns: [/^\s*$/, /^total /] },
  generic: { max: 200, patterns: [] },
};

const dropFilter = ({ max, patterns }) => (raw) =>
  finish(toLines(raw).filter((l) => !patterns.some((p) => p.test(l))), max);

function jsTest(raw) {
  // Karma prints one progress line per test: keep only failures and the final count.
  const lines = toLines(raw).filter((l) => {
    const m = /Executed (\d+) of (\d+)/.exec(l);
    return !m || m[1] === m[2] || l.includes('FAILED');
  });
  return dropFilter(DROP.jsTest)(lines.join('\n'));
}

function maven(raw, args) {
  if (args.some((a) => /dependency:(tree|list)$/.test(a))) return mavenTree(raw);
  if (!args.some((a) => LIFECYCLE.test(a))) return finish(toLines(raw), 200);
  const out = [];
  const warnings = new Set();
  let trace = -1; // -1: outside a failure block, otherwise remaining lines to keep
  let reactor = false;
  let compilationSeen = false;
  let skipRepeat = false;
  let detail = false; // lines after a compile error, such as "  symbol:   class Foo"
  for (const l of toLines(raw)) {
    if (/Download(ing|ed) from|^Progress \(/.test(l)) continue;
    if (/<<< (FAILURE|ERROR)!/.test(l)) { out.push(l); trace = 20; continue; }
    if (trace >= 0) {
      if (/^\[(INFO|WARNING|ERROR)\]/.test(l)) trace = -1; // fall through to the normal rules
      else {
        if (l.trim() && !FRAMEWORK.test(l)) {
          if (trace > 0) { out.push(l); trace--; }
          else if (/^Caused by: /.test(l)) out.push(l);
        }
        continue;
      }
    }
    if (detail && l.trim() && !l.startsWith('[')) { out.push(l); continue; }
    detail = false;
    if (/^\[ERROR\]/.test(l)) {
      if (/COMPILATION ERROR/.test(l)) compilationSeen = true;
      const line = l.replace(/\s*-> \[Help \d+\]\s*$/, '');
      if (/^\[ERROR\]\s*$/.test(line)) { if (line !== l.trimEnd()) skipRepeat = false; continue; }
      if (/\[Help \d+\]|Re-run Maven|full stack trace|For more information about|After correcting the problems|^\[ERROR\]\s+mvn <args>/.test(line)) continue;
      if (skipRepeat) continue;
      out.push(line);
      detail = /\.(java|kt):\[?\(?\d/.test(line);
      // Maven prints every compile error a second time below this line.
      if (compilationSeen && /Failed to execute goal .*Compilation failure/.test(line)) skipRepeat = true;
      continue;
    }
    skipRepeat = false;
    if (/^\[WARNING\]/.test(l)) {
      if (l.trim() !== '[WARNING]' && !warnings.has(l) && warnings.size < 10) { warnings.add(l); out.push(l); }
      continue;
    }
    if (/Reactor Summary/.test(l)) reactor = true;
    if (/BUILD (SUCCESS|FAILURE)/.test(l)) reactor = false;
    if (/^\[INFO\] -+$/.test(l) || /^\[INFO\]\s*$/.test(l)) continue;
    if (reactor || /BUILD (SUCCESS|FAILURE)|Total time:|Tests run: \d+, Failures: \d+, Errors: \d+, Skipped: \d+\s*$|Building (jar|war):/.test(l)) out.push(l);
  }
  return finish(out, 150);
}

function mavenTree(raw) {
  const out = toLines(raw)
    .filter((l) => /^\[ERROR\] \S|BUILD FAILURE/.test(l) || /^\[INFO\] (?!---)[ |+\\-]*[\w.-]+:[\w.-]+:/.test(l))
    .map((l) => l.replace(/^\[INFO\] /, ''));
  return finish(out, 250);
}

function gradle(raw, args) {
  if (args.some((a) => /(^|:)dependencies$/.test(a))) return finish(toLines(raw), 250);
  const out = [];
  let keep = 0; // lines still kept after a "... FAILED" line
  let wrong = false; // inside the "* What went wrong:" block
  for (const l of toLines(raw)) {
    if (/^\* What went wrong:/.test(l)) wrong = true;
    if (/^\* (Try|Exception is):/.test(l)) { wrong = false; continue; }
    if (wrong) { out.push(l); continue; }
    if (/ FAILED$/.test(l)) { out.push(l); keep = 8; continue; }
    if (keep > 0) {
      if (!l.trim() || /^> Task/.test(l)) keep = 0;
      else {
        if (!FRAMEWORK.test(l)) { out.push(l); keep--; }
        continue;
      }
    }
    if (/^e: |error:|warning:|^\s+\^\s*$|^\s+(symbol|location):|BUILD (SUCCESSFUL|FAILED)|tests? completed|actionable tasks?|^FAILURE:/.test(l)) out.push(l);
  }
  return finish(out, 150);
}

function gitStatus(raw) {
  const all = toLines(raw).filter(Boolean);
  if (all.length === 1 && all[0].startsWith('## ')) return { text: `${all[0]}\nclean`, truncated: false };
  return finish(all, 60);
}

function gitLog(raw, args) {
  const res = finish(toLines(raw), 200);
  const count = res.text ? res.text.split('\n').length : 0;
  if (args.includes('--max-count=20') && count >= 20) res.text += '\n[ktk: limited to 20 commits; add -n <count> for more]';
  return res;
}

function gitDiff(raw) {
  const out = [];
  let count = 0;
  let skipped = 0;
  let dropped = false;
  const flush = () => {
    if (skipped > 0) { out.push(`… ${skipped} more lines in this file …`); dropped = true; }
    skipped = 0;
  };
  for (const l of toLines(raw)) {
    if (l.startsWith('diff --git ')) { flush(); count = 0; out.push(l); continue; }
    if (/^(index |similarity |dissimilarity )/.test(l)) continue;
    count++;
    if (count > 150) skipped++; else out.push(l);
  }
  flush();
  const res = finish(out, 500, 300, true);
  return { text: res.text, truncated: res.truncated || dropped };
}

function search(raw) {
  const perFile = new Map();
  const out = [];
  for (const l of toLines(raw)) {
    if (!l) continue;
    const m = /^(.+?):\d+:/.exec(l);
    if (m) {
      const n = (perFile.get(m[1]) || 0) + 1;
      perFile.set(m[1], n);
      if (n > 10) continue;
    }
    out.push(l);
  }
  const extra = [...perFile].filter(([, n]) => n > 10).map(([file, n]) => `${file}: +${n - 10} more matches`);
  const res = finish(out, 100, 200);
  return {
    text: [res.text, ...extra].join('\n'),
    truncated: res.truncated || extra.length > 0,
  };
}

const isNoise = (p) => p.split(/[\\/]/).some((part) => NOISE_DIRS.includes(part));

function find(raw, args) {
  const all = toLines(raw).filter(Boolean);
  if (args.some(isNoise)) return finish(all, 150);
  const kept = all.filter((l) => !isNoise(l));
  const res = finish(kept, 150);
  const hidden = all.length - kept.length;
  if (hidden > 0) res.text = [res.text, `[ktk: ${hidden} paths hidden in build or dependency folders]`].filter(Boolean).join('\n');
  return res;
}

const FILTERS = {
  generic: dropFilter(DROP.generic), npm: dropFilter(DROP.npm), ngBuild: dropFilter(DROP.ngBuild),
  lint: dropFilter(DROP.lint), pytest: dropFilter(DROP.pytest), pip: dropFilter(DROP.pip), ls: dropFilter(DROP.ls),
  jsTest, maven, gradle, gitStatus, gitLog, gitDiff, search, find,
};
module.exports = { FILTERS, NOISE_DIRS };
