'use strict';
const { toLines, clip, limit, finish } = require('./text');
const { isNoise, paths } = require('./paths');

// Stack frames that never point to the user's code.
const FRAMEWORK = /^\s*(at (app\/\/|java\.base\/)?(org\.(junit|apache\.(maven|tomcat|catalina|coyote)|gradle|springframework|hibernate|mockito|assertj)|java\.|javax\.|jakarta\.|jdk\.|sun\.|com\.sun\.|worker\.org\.gradle)|\.\.\. \d+ (more|common frames omitted))/;
const LIFECYCLE = /^(clean|validate|compile|test-compile|test|integration-test|package|verify|install|deploy)$/;

const DROP = {
  npm: { max: 150, patterns: [
    /^\s*$/, /^> /, /^npm (warn|WARN) deprecated/, /looking for funding|`npm fund`/, /^npm (http|timing|sill|verb)/,
    /^npm (error|ERR!)( \d+)?\s*$/, /^npm (error|ERR!) A complete log of this run/, /^To address .*, run:$|^  npm audit fix|^Run `npm audit` for details/,
  ] },
  ngBuild: { max: 120, patterns: [
    /^\s*$/, /^[\u2801-\u28FF]/, /^\s*(Initial|Lazy) chunk files/, /\.(js|css)\s+\|/, /^\s*\|(?!\s*Initial total)/,
    /- Generating|Building\.\.\./, /^> /,
  ] },
  jsTest: { max: 150, patterns: [
    /^\s*$/, /^> /, /^\s*[✓✔√]/, /Building\.\.\./, /^\s*(Initial|Lazy) chunk files/, /\|\s+[\d.]+ (bytes|[kM]B) \|/, /^\s+\| Initial total/, /^\s*PASS\s/, /(INFO|DEBUG) \[/, /^\s*at .*(node_modules|node:internal|\(<anonymous>\)$)/,
    /^(?!\s*All files).*\|\s+100 \|\s+100 \|\s+100 \|\s+100 \|/, // fully covered files
  ] },
  lint: { max: 150, patterns: [/^\s*$/, /^> /] },
  pytest: { max: 150, patterns: [
    /^(platform |cachedir:|rootdir:|configfile:|plugins:|collecting |collected )/,
    /^[\w/\\.-]+\.py [.sx]+\s*(\[\s*\d+%\])?$/, / PASSED(\s|$)/,
    /^\S+\.py\s+\d+\s+0(\s+\d+\s+0)?\s+100%$/, // fully covered files
  ] },
  pip: { max: 80, patterns: [
    /^\s*$/, /Requirement already satisfied/, /^\s*(Downloading|Using cached|Collecting|Obtaining)/, /━/, /^\[notice\]/,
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

const PYTEST_INTERNAL = /[\\/](_pytest|pluggy)[\\/]|^<frozen importlib|[\\/]importlib[\\/]__init__\.py|[\\/]lib[\\/]python[\d.]+[\\/]ast\.py|[\\/]Lib[\\/]ast\.py/;

function pytest(raw) {
  let internal = false; // inside a traceback entry of pytest itself
  const lines = toLines(raw).filter((l) => {
    if (/^\S.*:\d+: in |^ {2}File "/.test(l)) { internal = PYTEST_INTERNAL.test(l); return !internal; }
    if (internal && /^ {4}/.test(l)) return false;
    internal = false;
    return true;
  });
  return dropFilter(DROP.pytest)(lines.join('\n'));
}

const pip = (raw, args) => (args.includes('list') || args.includes('show')
  ? finish(toLines(raw), 300) : dropFilter(DROP.pip)(raw));

function maven(raw, args) {
  if (args.some((a) => /dependency:(tree|list)$/.test(a))) return mavenTree(raw);
  if (args.some((a) => /^(-X|--debug)$/.test(a)) || !args.some((a) => LIFECYCLE.test(a))) return finish(toLines(raw), 200);
  const out = [];
  const warnings = new Set();
  let trace = -1; // -1: outside a failure block, otherwise remaining lines to keep
  let reactor = false;
  let compilationSeen = false;
  let skipRepeat = false;
  let appFailure = 0; // remaining lines of the Spring Boot "APPLICATION FAILED TO START" report
  let detail = false; // lines after a compile error, such as "  symbol:   class Foo"
  for (const l of toLines(raw)) {
    if (/Download(ing|ed) from|^Progress \(/.test(l)) continue;
    if (l === 'APPLICATION FAILED TO START') { out.push(l); appFailure = 12; continue; }
    if (appFailure > 0) {
      if (/^(\[|\d{4}-)/.test(l)) appFailure = 0;
      else { if (/[^*\s]/.test(l)) { out.push(l); appFailure--; } continue; }
    }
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
      if (/\[Help \d+\]|Re-run Maven|full stack trace|For more information about|After correcting the problems|^\[ERROR\]\s+mvn <args>|See dump files/.test(line)) continue;
      if (skipRepeat) continue;
      out.push(line);
      detail = /\.(java|kt):\[?\(?\d/.test(line);
      // Maven prints every compile error a second time below this line.
      if (compilationSeen && /Failed to execute goal .*Compilation failure/.test(line)) skipRepeat = true;
      continue;
    }
    skipRepeat = false;
    if (/^\[WARNING\]/.test(l)) {
      if (/Tests run: .*Time elapsed|To suppress warnings about/.test(l)) continue;
      if (/Tests run: /.test(l)) { out.push(l); continue; } // totals are warnings when tests were skipped
      if (l.trim() !== '[WARNING]' && !warnings.has(l) && warnings.size < 10) { warnings.add(l); out.push(l); }
      continue;
    }
    if (/Reactor Summary/.test(l)) reactor = true;
    if (/BUILD (SUCCESS|FAILURE)/.test(l)) reactor = false;
    if (/^\[INFO\] -+$/.test(l) || /^\[INFO\]\s*$/.test(l)) continue;
    if (reactor || /BUILD (SUCCESS|FAILURE)|Total time:|Tests run: \d+, Failures: \d+, Errors: \d+, Skipped: \d+\s*$|Building (jar|war):/.test(l)) out.push(l);
  }
  return finish(out, 150, 500);
}

function mavenTree(raw) {
  const out = toLines(raw)
    .filter((l) => /^\[ERROR\] \S|BUILD FAILURE/.test(l) || /^\[INFO\] (?!---)[ |+\\-]*[\w.-]+:[\w.-]+:/.test(l))
    .map((l) => l.replace(/^\[INFO\] /, ''));
  return finish(out, 250);
}

const GRADLE_NOISE = [
  /^> Task \S+( (UP-TO-DATE|NO-SOURCE|FROM-CACHE|SKIPPED))?$/, /^> (Configure project|Transform) /, / PASSED$/,
  /^(Starting a Gradle Daemon|Daemon will be stopped|Calculating task graph|Reusing configuration cache|Configuration cache entry)/,
  /^(Consider enabling configuration cache|Deprecated Gradle features|You can use '--warning-mode|For more on this, please refer)/,
  /^(\[Incubating\]|Download(ing)? http|Wrote \w+ report|INSTRUMENTATION_)/, /^\* Get more help at/,
  // Only printed with --info
  /^(Caching disabled for|Build cache |Task ':|Starting process |Successfully started process|Finished generating|Generating HTML|Watched directory|file or directory '|Compiling with |Resolve mutations for|Initialized native|Virtual file system|Skipping task )/,
  /^  (Build cache is disabled|No history is available|Task has failed previously|Output property |Input property |Caching has not been enabled)/,
];

function gradle(raw, args) {
  if (args.some((a) => /(^|:)dependencies$/.test(a))) return finish(toLines(raw), 250);
  const out = [];
  const seen = new Set();
  let frames = 0; // stack frames kept since the last other line
  let wrong = false; // inside the "* What went wrong:" block
  let skipHints = false; // inside the "* Try:" block
  let hiddenMessage = false;
  let welcome = false; // release notes printed once per Gradle version
  // With --info, everything before the first failure is noise.
  const info = args.some((a) => /^(-i|--info|-d|--debug)$/.test(a)) && /^> Task .* FAILED|^FAILURE:/m.test(raw);
  let started = !info;
  for (const l of toLines(raw)) {
    if (!started && !/^(> Task .* FAILED|FAILURE:)/.test(l)) continue;
    started = true;
    if (/^Welcome to Gradle /.test(l)) welcome = true;
    if (welcome) { if (/^For more details see /.test(l)) welcome = false; continue; }
    if (!l.trim()) continue;
    if (/^\* (Try|Exception is):/.test(l)) { skipHints = true; wrong = false; continue; }
    if (skipHints) { if (!/^(\* What|BUILD |=+$|\d+: )/.test(l)) continue; skipHints = false; }
    if (GRADLE_NOISE.some((p) => p.test(l)) || FRAMEWORK.test(l)) continue;
    if (/^\s+at /.test(l)) { if (++frames <= 8) out.push(l); continue; }
    frames = 0;
    if (/^\* What went wrong:/.test(l)) wrong = true;
    // Newer Gradle versions repeat the compiler output inside this block.
    if (wrong && seen.has(l.trim())) continue;
    if (/^\s+[\w.$]+(Error|Exception) at \w+\.\w+:\d+$/.test(l)) hiddenMessage = true;
    seen.add(l.trim());
    out.push(l);
  }
  const res = finish(out, 150, 500);
  if (hiddenMessage) res.note = '[ktk: Gradle hides assertion messages; add -i to see them]';
  if (res.note) res.text += `\n${res.note}`;
  return res;
}

function gitStatus(raw) {
  const all = toLines(raw).filter(Boolean);
  if (all.length === 1 && all[0].startsWith('## ') && all[0] !== '## HEAD (no branch)') return finish([all[0], 'clean'], 2);
  const res = finish(all, 60);
  if (all.some((l) => /^(UU|AA|DD|AU|UA|DU|UD) /.test(l) || l === '## HEAD (no branch)')) {
    res.text += '\n[ktk: conflict, rebase or detached HEAD; run "ktk raw git status" for details]';
  }
  return res;
}

function gitLog(raw, args) {
  const res = finish(toLines(raw), 200);
  const count = res.text ? res.text.split('\n').length : 0;
  if (args.includes('--max-count=20') && count >= 20) res.text += '\n[ktk: limited to 20 commits; add -n <count> for more]';
  return res;
}

// Source code is never shortened, only divided into pages. Lines are cut at 2000 characters.
const SOURCE_LINES = 500;
const LOCK_FILE = /(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock)"?$/;

// Prints diffs unchanged. Only the changes in lock files are hidden.
function gitDiff(raw) {
  const full = toLines(raw);
  if (full[full.length - 1] === '') full.pop();
  let lock = false;
  let count = 0;
  const keep = full.map((l) => {
    if (/^diff --(git|cc|combined) /.test(l)) { lock = LOCK_FILE.test(l); count = 0; }
    return !lock || count++ < 10;
  });
  const shown = limit(keep, SOURCE_LINES, true);
  const res = clip(full, shown, 2000);
  // Names the files behind the last shown line, so that none is overlooked.
  const later = full.filter((l, i) => !shown[i] && /^diff --(git|cc|combined) /.test(l)).map((l) => l.replace(/^diff --\w+ (a\/.* b\/)?/, ''));
  if (later.length) res.text += `\n[ktk: ${later.length} more files in the hidden lines: ${later.slice(0, 20).join(', ')}${later.length > 20 ? ', …' : ''}]`;
  return res;
}

// File content printed by "git show <revision>:<path>" and "git blame".
function content(raw) {
  const lines = toLines(raw);
  if (lines[lines.length - 1] === '') lines.pop();
  return clip(lines, limit(lines.map(() => true), SOURCE_LINES, true), 2000);
}

// Prints each file name once, followed by its matches as "<line>:<text>".
function search(raw, args) {
  const all = toLines(raw).filter(Boolean);
  const parsed = all.map((l) => /^(.+?):(\d+):(.*)$/.exec(l));
  const showNoise = args.some(isNoise);
  const visible = all.map((l, i) => showNoise || !parsed[i] || !isNoise(parsed[i][1]));
  const kept = all.filter((l, i) => visible[i]);
  const matches = parsed.filter((m, i) => m && visible[i]);
  const files = new Map();
  for (const m of matches) files.set(m[1], [...(files.get(m[1]) || []), `${m[2]}:${m[3]}`]);
  let full = kept;
  if (matches.length === kept.length && matches.length > files.size) {
    const grouped = [];
    for (const [file, hits] of files) {
      grouped.push(file.replace(/\\/g, '/').replace(/^\.\/(?=.)/, ''));
      for (const hit of hits) grouped.push(` ${hit}`);
    }
    if (grouped.join('\n').length < kept.join('\n').length) full = grouped;
  }
  // Every match is kept. Long results are divided into pages.
  const res = clip(full, limit(full.map(() => true), 400, true), 500);
  if (res.hidden.length) res.text += `\n[ktk: ${kept.length} matches in ${files.size || 'several'} files; a narrower search is better than reading all pages]`;
  if (kept.length < all.length) res.text += `${res.text ? '\n' : ''}[ktk: ${all.length - kept.length} matches skipped in build or dependency folders; name the folder to search it]`;
  return res;
}

const FILTERS = {
  generic: dropFilter(DROP.generic), npm: dropFilter(DROP.npm), ngBuild: dropFilter(DROP.ngBuild),
  lint: dropFilter(DROP.lint), ls: dropFilter(DROP.ls),
  jsTest, pytest, pip, content, maven, gradle, gitStatus, gitLog, gitDiff, search,
  paths: (raw, args) => paths(raw, args, toLines),
};
module.exports = { FILTERS };
