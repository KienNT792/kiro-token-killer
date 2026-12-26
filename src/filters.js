'use strict';
const { toLines, finish } = require('./text');

// Stack frames that never point to the user's code.
const FRAMEWORK = /^\s*(at (app\/\/|java\.base\/)?(org\.(junit|apache\.(maven|tomcat|catalina|coyote)|gradle|springframework|hibernate|mockito|assertj)|java\.|javax\.|jakarta\.|jdk\.|sun\.|com\.sun\.|worker\.org\.gradle)|\.\.\. \d+ (more|common frames omitted))/;
const NOISE_DIRS = ['node_modules', '.git', 'target', 'build', 'dist', '.gradle', '.angular', '__pycache__', '.venv'];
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
  if (hiddenMessage) res.text += '\n[ktk: Gradle hides assertion messages; add -i to see them]';
  return res;
}

function gitStatus(raw) {
  const all = toLines(raw).filter(Boolean);
  if (all.length === 1 && all[0].startsWith('## ') && all[0] !== '## HEAD (no branch)') return { text: `${all[0]}\nclean`, truncated: false };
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

const LOCK_FILE = /(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock)"?$/;

function gitDiff(raw) {
  const out = [];
  let limit = Infinity; // no limit before the first file header
  let count = 0;
  let skipped = 0;
  let dropped = false;
  const flush = () => {
    if (skipped > 0) { out.push(`… ${skipped} more lines in this file …`); dropped = true; }
    skipped = 0;
  };
  for (const l of toLines(raw)) {
    if (/^diff --(git|cc|combined) /.test(l)) { flush(); count = 0; limit = LOCK_FILE.test(l) ? 10 : 150; out.push(l); continue; }
    if (limit !== Infinity && /^(index |similarity |dissimilarity )/.test(l)) continue;
    count++;
    if (count > limit) skipped++; else out.push(l);
  }
  flush();
  const res = finish(out, 500, 300, true);
  return { text: res.text, truncated: res.truncated || dropped };
}

// File content printed by "git show <revision>:<path>".
const content = (raw) => finish(toLines(raw), 400, 500, true);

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
  lint: dropFilter(DROP.lint), ls: dropFilter(DROP.ls),
  jsTest, pytest, pip, content, maven, gradle, gitStatus, gitLog, gitDiff, search, find,
};
module.exports = { FILTERS, NOISE_DIRS };
