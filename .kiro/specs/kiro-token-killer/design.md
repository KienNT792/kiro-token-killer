# Design Document

## Overview

`ktk` has two entry points that share one code base:

1. `ktk hook` is started by Kiro before a shell command. It reads JSON from stdin and returns a changed command. It never starts another process.
2. `ktk <tool> [args]` starts the real tool, filters the output and prints the result.

How to read this document:

- Code blocks marked **Copy exactly** are tested. Copy them character by character, including regular expressions.
- Everything else is specified by signatures, tables and numbered steps. Follow the numbers in order.
- `test/vectors.json` holds exact expected results. If code and Vectors disagree, the code is wrong.

## Architecture

```mermaid
flowchart LR
  Kiro -->|JSON on stdin| hook[ktk hook]
  hook --> rewrite[rewrite.js]
  rewrite -->|updatedInput| Kiro
  Kiro -->|ktk mvn test| cli[cli.js] --> run[run.js]
  run --> plan[plan.js] --> tools[tools.js]
  tools --> context[context.js]
  tools --> java[java.js]
  run --> spawn[spawn.js] --> Tool[real tool]
  run --> mask[mask.js] --> filters[filters.js] --> text[text.js]
  run --> store[store.js]
```

### Files

| File | Content | May require (project files) |
|---|---|---|
| `package.json` | package definition | |
| `bin/ktk.js` | process entry | `src/cli.js` |
| `src/text.js` | text helpers | |
| `src/paths.js` | path lists as a tree | `text` |
| `src/filters.js` | all Filters | `text`, `paths` |
| `src/rewrite.js` | Rewriter | |
| `src/spawn.js` | process start, output collector | |
| `src/context.js` | context object, configuration, executable search | |
| `src/store.js` | logs and statistics | |
| `src/java.js` | Maven and JDK selection | `context` |
| `src/mask.js` | masking of sensitive data | |
| `src/terminal.js` | Command Prompt in Kiro: marks, settings | |
| `src/hook.js` | hook logic | `rewrite` |
| `src/plan.js` | tool name and arguments to a run plan | `rewrite` |
| `src/tools.js` | real executable lookup used by the plan | `context`, `java` |
| `src/native.js` | `tree`, `dir` and `cat` | `text`, `paths` |
| `src/setup.js` | `ktk install`, `ktk uninstall` | `context`, `terminal` |
| `src/update.js` | `ktk update` | |
| `src/report.js` | `ktk doctor`, `ktk gain` | `context`, `java`, `store`, `mask`, `terminal` |
| `src/run.js` | Runner | all of the above except `hook`, `setup`, `update`, `report` |
| `src/cli.js` | command dispatch | all |

The folders `bench` and `docs` and the file `CHANGELOG.md` are maintained outside this specification. Create no other source files. Load project modules with relative paths, for example `require('./text')`.

## Components and Interfaces

### package.json

**Copy exactly:**

```json
{
  "name": "kiro-token-killer",
  "version": "1.0.0-rc.3",
  "description": "Shortens command output before Kiro reads it",
  "private": true,
  "license": "UNLICENSED",
  "bin": { "ktk": "bin/ktk.js" },
  "files": ["bin", "src"],
  "engines": { "node": ">=18" },
  "scripts": { "test": "node --test" }
}
```

### bin/ktk.js

**Copy exactly:**

```js
#!/usr/bin/env node
'use strict';
require('../src/cli').main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
```

### src/text.js

**Copy exactly** as the complete file:

```js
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
```

### src/paths.js

Used by `filters.js` and `native.js`. A tree is used because Java paths repeat long package folders in every line.

**Copy exactly** as the complete file:

```js
'use strict';
const { clip, limit } = require('./text');

const NOISE_DIRS = ['node_modules', '.git', 'target', 'build', 'dist', '.gradle', '.angular', '__pycache__', '.venv'];
const MAX_LINES = 400;

const isNoise = (p) => p.split(/[\\/]/).some((part) => NOISE_DIRS.includes(part));

// Prints each folder once and its content indented by one space.
// A folder that only contains one folder shares its line: "src/main/java/com/acme/".
function toTree(paths) {
  const root = new Map();
  for (const p of paths) {
    const parts = p.split('/');
    let node = root;
    parts.forEach((part, i) => {
      if (part === '' && i === parts.length - 1) return; // trailing slash of a folder
      if (!node.has(part)) node.set(part, { children: new Map(), folder: false });
      const entry = node.get(part);
      if (i < parts.length - 1) entry.folder = true;
      node = entry.children;
    });
  }
  const out = [];
  const walk = (node, level) => {
    for (const [name, entry] of node) {
      let label = name;
      let { children, folder } = entry;
      while (children.size === 1 && [...children.values()][0].folder) {
        const [[next, only]] = children;
        label += `/${next}`;
        ({ children, folder } = only);
      }
      out.push(`${' '.repeat(level)}${label}${folder ? '/' : ''}`);
      walk(children, level + 1);
    }
  };
  walk(root, 0);
  return out;
}

// Shows a list of paths, as a tree when that is shorter.
function showPaths(list) {
  const paths = list.map((p) => p.replace(/\\/g, '/').replace(/^\.\/(?=.)/, ''));
  const tree = toTree([...paths].sort());
  const isTree = paths.length > 3 && tree.join('\n').length < paths.join('\n').length * 0.9;
  const full = isTree ? tree : paths;
  // Only the start is kept, because the end of a tree is unclear without its parent folders.
  const res = clip(full, limit(full.map(() => true), MAX_LINES, true), 500);
  return { ...res, isTree, count: paths.length };
}

// Filter for commands that print one path per line.
function paths(raw, args, toLines) {
  const lines = toLines(raw).filter(Boolean);
  const messages = lines.filter((l) => /^(find|grep|rg|git|fatal|error|warning|FINDSTR): /.test(l));
  const all = lines.filter((l) => !messages.includes(l));
  const kept = args.some(isNoise) ? all : all.filter((l) => !isNoise(l));
  const res = showPaths(kept);
  const notes = [...messages.slice(0, 10)];
  if (res.isTree) notes.push(`[ktk: ${kept.length} paths as a tree]`);
  if (kept.length < all.length) notes.push(`[ktk: ${all.length - kept.length} paths skipped in build or dependency folders; name the folder to list it]`);
  return { ...res, text: [res.text, ...notes].filter(Boolean).join('\n') };
}

module.exports = { NOISE_DIRS, isNoise, toTree, showPaths, paths };
```

### src/filters.js

Every Filter has the signature `(raw: string, args: string[]) => { text, truncated, full, hidden }`. `full` holds all lines after noise removal. `hidden` holds the hidden ranges as `[from, to]`, counted from 1 in `full`. Filters are pure functions.

**Copy exactly** as the complete file:

```js
'use strict';
const { toLines, clip, limit, finish } = require('./text');
const { isNoise, paths } = require('./paths');

// Stack frames that never point to the user's code.
const FRAMEWORK = /^\s*(at (app\/\/|java\.base\/)?(org\.(junit|apache\.(maven|tomcat|catalina|coyote)|gradle|springframework(?!\.samples)|hibernate|mockito|assertj)|java\.|javax\.|jakarta\.|jdk\.|sun\.|com\.sun\.|worker\.org\.gradle)|\.\.\. \d+ (more|common frames omitted))/;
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
  jsTest: { max: 250, patterns: [
    /^\s*$/, /^> /, /^\s*[✓✔√]/, /Building\.\.\./, /^\s*(Initial|Lazy) chunk files/, /\|\s+[\d.]+ (bytes|[kM]B) \|/, /^\s+\| Initial total/, /^\s*PASS\s/, /(INFO|DEBUG) \[/, /^\s*at .*(node_modules|node:internal|\(<anonymous>\)$)/,
    /^(?!\s*All files).*\|\s+100 \|\s+100 \|\s+100 \|\s+100 \|/, // fully covered files
  ] },
  lint: { max: 150, patterns: [/^\s*$/, /^> /] },
  pytest: { max: 250, patterns: [
    /^(platform |cachedir:|rootdir:|configfile:|plugins:|collecting |collected )/,
    /^([\w/\\.-]+\.py )?[.sxXFE]+\s*\[\s*\d+%\]$/, /^[\w/\\.-]+\.py [.sx]+$/, / PASSED(\s|$)/,
    /^\S+\.py\s+\d+\s+0(\s+\d+\s+0)?\s+100%$/, // fully covered files
  ] },
  pip: { max: 80, patterns: [
    /^\s*$/, /Requirement already satisfied/, /^\s*(Downloading|Using cached|Collecting|Obtaining)/, /━/, /^\[notice\]/,
  ] },
  ls: { max: 120, patterns: [/^\s*$/, /^total /] },
  generic: { max: 200, patterns: [] },
};

const MAX_FAILURES = 10; // failures printed with details

// Prints test names as "OrderTest: a, b, c x12" in lines of moderate length. x12: parameter sets.
function nameLines(names) {
  const classes = new Map();
  for (const full of names) {
    const name = full.replace(/(\w)\s*[[({].*$/, '$1');
    const m = /^(.*[.\\/:> ])?([^.\\/:> ]+)$/.exec(name) || [0, '', name];
    const owner = (m[1] || '').replace(/[.:> ]+$/, '');
    classes.set(owner, [...(classes.get(owner) || []), m[2]]);
  }
  const out = [];
  for (const [owner, tests] of classes) {
    let line = `  ${owner ? `${owner}: ` : ''}`;
    for (const test of [...new Set(tests)]) {
      const count = tests.filter((t) => t === test).length;
      const t = count > 1 ? `${test} x${count}` : test;
      if (line.length > 200) { out.push(line); line = '    '; }
      line += `${line.endsWith(' ') ? '' : ', '}${t}`;
    }
    out.push(line);
  }
  return out;
}

// items: lines, or failures as { name, key, lines }. Failures with the same key have the same cause:
// the first one is printed, the others are named. Returns { lines, dropped } where dropped holds the names
// of failures behind the limit, which are not mentioned at all.
function groupFailures(items) {
  const groups = new Map();
  for (const it of items) {
    if (typeof it === 'string') continue;
    if (!groups.has(it.key)) groups.set(it.key, []);
    groups.get(it.key).push(it);
  }
  // The most frequent errors are the most useful ones.
  const shown = new Set([...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, MAX_FAILURES).map(([key]) => key));
  const lines = [];
  const dropped = [];
  for (const it of items) {
    if (typeof it === 'string') { lines.push(it); continue; }
    if (!shown.has(it.key)) { dropped.push(it.name); continue; }
    const group = groups.get(it.key);
    if (group[0] !== it) continue;
    lines.push(...it.lines);
    if (group.length > 1) lines.push(`[ktk: the same error in ${group.length - 1} more tests:]`, ...nameLines(group.slice(1).map((g) => g.name)));
  }
  return { lines, dropped };
}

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
  return dropFilter(DROP.pytest)(shortenSections(lines).join('\n'));
}

// One section per failed test: "____ test_name ____", source code, "> failing line", "E  message", "file:line: Error".
function shortenSections(lines) {
  const items = [];
  const summary = new Map(); // test without parameters -> its summary lines
  let section = null;
  let source = []; // source lines in front of the failing line
  const flush = (keep) => {
    if (source.length > keep) section.lines.push('    …');
    section.lines.push(...source.slice(source.length - Math.min(keep, source.length)));
    source = [];
  };
  for (const l of lines) {
    const head = /^_{3,} (.+?) _{3,}$/.exec(l);
    if (head || /^={3,} /.test(l)) {
      if (section) flush(3);
      section = head && { name: head[1], key: l, lines: [l] };
      items.push(section || l);
      continue;
    }
    if (section) {
      if (/^( {4}|\s*$)/.test(l)) { source.push(l); continue; }
      flush(/^>/.test(l) ? 3 : 20);
      section.lines.push(l);
      if (/^\S+:\d+: \w/.test(l)) section.key = l; // the last location is where the error was raised
      continue;
    }
    const failed = /^(FAILED|ERROR) ([^[]+)(\[|$)/.exec(l.replace(/ - .*$/, ''));
    if (failed) {
      if (!summary.has(failed[2])) { summary.set(failed[2], []); items.push({ key: `summary ${failed[2]}`, summary: failed[2], lines: [] }); }
      summary.get(failed[2]).push(l);
      continue;
    }
    items.push(l);
  }
  if (section) flush(3);
  // Many parameter sets of one test: the first three are enough.
  const flat = items.map((it) => {
    if (!it.summary) return it;
    const all = summary.get(it.summary);
    return all.length <= 5 ? all : [...all.slice(0, 3), `[ktk: ${all.length - 3} more parameter sets of ${it.summary}]`];
  }).flat();
  const res = groupFailures(flat);
  if (res.dropped.length) {
    const at = res.lines.findIndex((l) => /^={3,} short test summary/.test(l));
    res.lines.splice(at < 0 ? res.lines.length : at, 0, `[ktk: ${res.dropped.length} more failures with other errors, see the summary]`);
  }
  return res.lines;
}

const pip = (raw, args) => (args.includes('list') || args.includes('show')
  ? finish(toLines(raw), 300) : dropFilter(DROP.pip)(raw));

function maven(raw, args) {
  if (args.some((a) => /dependency:(tree|list)$/.test(a))) return mavenTree(raw);
  if (args.some((a) => /^(-X|--debug)$/.test(a)) || !args.some((a) => LIFECYCLE.test(a))) return finish(toLines(raw), 200);
  const out = [];
  const warnings = new Set();
  let failure = null;
  let project = ''; // start of a stack frame of the project's own code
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
    if (/<<< (FAILURE|ERROR)!/.test(l)) {
      const name = (/^\[ERROR\]\s+(?:Tests run:.*)?(\S*)/.exec(l) || [0, ''])[1];
      failure = { name, key: '', lines: [l] };
      // Frames below the first three packages of the test belong to the project, even in "org.hibernate.search".
      const own = /^((?:[a-z_]\w*\.){2,3})/.exec(name);
      if (own) project = `at ${own[1]}`;
      out.push(failure);
      trace = 20;
      continue;
    }
    if (trace >= 0) {
      if (/^\[(INFO|WARNING|ERROR)\]/.test(l)) trace = -1; // fall through to the normal rules
      else {
        if (l.trim() && (!FRAMEWORK.test(l) || (project && l.trimStart().startsWith(project)))) {
          if (trace > 0) { failure.lines.push(l); trace--; }
          else if (/^Caused by: /.test(l)) failure.lines.push(l);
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
  return finish(mavenFailures(out), 250, 500);
}

function mavenFailures(out) {
  for (const f of out) {
    if (typeof f === 'string') continue;
    // The same message at the same place of the project's code.
    const place = f.lines.findIndex((l) => /^\s+at /.test(l));
    f.key = f.name ? f.lines.slice(1, place < 0 ? undefined : place + 1).join('\n') || f.lines[0] : f.lines[0];
  }
  const { lines, dropped } = groupFailures(out);
  const from = lines.findIndex((l) => /^\[ERROR\] (Failures|Errors):\s*$/.test(l));
  if (from < 0) return dropped.length ? [...lines, `[ktk: ${dropped.length} more tests failed with other errors:]`, ...nameLines(dropped)] : lines;
  const to = lines.findIndex((l, i) => i > from && /Tests run: \d+, Failures:/.test(l));
  // The summary repeats every failure in one line. It is needed only when failures were left out above.
  if (dropped.length > 0 && to > 0) {
    // "[ERROR]   ATest.adds:12 message" belongs to a dropped "com.acme.ATest.adds". A message can have several lines.
    const wanted = new Set(dropped.map((n) => n.split('.').slice(-2).join('.')));
    let keep = true;
    const rest = lines.slice(from, to).filter((l) => {
      const m = /^\[ERROR\]\s{2,}([\w$]+\.[\w$]+)/.exec(l);
      if (m) keep = wanted.has(m[1]);
      else if (/^\[ERROR\] (Failures|Errors):/.test(l)) { keep = true; return false; }
      return keep;
    });
    lines.splice(from, to - from, `[ktk: ${dropped.length} more failures with other errors:]`, ...rest);
  } else if (out.filter((o) => typeof o !== 'string').length > 5 && to > 0) lines.splice(from, to - from);
  return lines;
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
  const res = finish(gradleFailures(out), 250, 500);
  if (hiddenMessage) res.note = '[ktk: Gradle hides assertion messages; add -i to see them]';
  if (res.note) res.text += `\n${res.note}`;
  return res;
}

// "OrderTest > adds() FAILED" is followed by indented lines with the error.
function gradleFailures(out) {
  const items = [];
  let failure = null;
  for (const l of out) {
    const m = /^(\S.* > .+) FAILED$/.exec(l);
    if (m) { failure = { name: m[1], key: l, lines: [l] }; items.push(failure); continue; }
    if (failure && /^\s+\S/.test(l)) {
      failure.lines.push(l);
      failure.key = failure.lines.slice(1).join('\n');
      continue;
    }
    failure = null;
    items.push(l);
  }
  const { lines, dropped } = groupFailures(items);
  if (dropped.length) lines.push(`[ktk: ${dropped.length} more tests failed with other errors:]`, ...nameLines(dropped));
  return lines;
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
module.exports = { FILTERS, LIFECYCLE };
```

### src/rewrite.js

**Copy exactly** as the complete file:

```js
'use strict';
// Harmless endings: ktk merges stderr itself and already shortens the output.
const ENDING = /^(2>&1|2>nul|\|\s*(?:(?:head|tail)(?:\s+-(?:n\s*)?\d+)?|more))(?=\s*(?:&|\||$))/i;
const ENDINGS = /(?:\s*(?:2>&1|2>nul|\|\s*(?:(?:head|tail)(?:\s+-(?:n\s*)?\d+)?|more)))+(\s*)$/i;

// Splits a cmd.exe command line on &&, || and & outside double quotes.
// Returns [segment, separator, segment, ...] or null when the line must not be touched.
function split(command) {
  if (/[\^\r\n]|\\"/.test(command)) return null;
  const parts = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '"') { quoted = !quoted; cur += c; continue; }
    if (quoted) { cur += c; continue; }
    if ((c === '2' && /\s$/.test(cur)) || (c === '|' && command[i + 1] !== '|')) {
      const m = ENDING.exec(command.slice(i));
      if (m) { cur += m[0]; i += m[0].length - 1; continue; }
    }
    const two = command.slice(i, i + 2);
    if (two === '&&' || two === '||') { parts.push(cur, two); cur = ''; i++; continue; }
    if (c === '&') { parts.push(cur, c); cur = ''; continue; }
    if ('|<>()'.includes(c)) return null;
    cur += c;
  }
  if (quoted) return null;
  parts.push(cur);
  return parts;
}

const BATCH_TOOLS = ['mvn', 'gradle', 'npm', 'ng', 'jest', 'vitest', 'tsc', 'eslint', 'prettier'];
const NPX_TOOLS = ['ng', 'jest', 'vitest', 'tsc', 'eslint', 'prettier'];
const PY_MODULES = ['pytest', 'mypy', 'pip'];
// The output of these tools is only a report, so "| tail" and similar can be dropped.
const REPORT_TOOLS = [...BATCH_TOOLS, 'pytest', 'mypy', 'ruff', 'pip'];
const some = (args, re) => args.some((a) => re.test(a));
const isWatch = (args) => some(args, /^(--watch|--watch=true|--watchAll|-w)$/);
const isJson = (args) => some(args, /^--?[\w-]*json|^json$|=json$/); // machine-readable output
const slash = (args) => some(args, /^\//); // cmd.exe style switch such as /f

// Skips the global options --no-pager and -C <path>. Returns the index of the git subcommand.
function gitSubIndex(args) {
  let i = 0;
  while (args[i] === '--no-pager' || args[i] === '-C') i += args[i] === '-C' ? 2 : 1;
  return i;
}

// Skips npm options before the command. Returns its index and the --prefix folder.
function npmScope(args) {
  let at = 0;
  let prefix = '';
  for (;;) {
    if (args[at] === '--prefix') { prefix = args[at + 1] || ''; at += 2; }
    else if (/^--prefix=/.test(args[at] || '')) { prefix = args[at].slice(9); at++; }
    else if (/^(-s|--silent)$/.test(args[at] || '')) at++;
    else return { at, prefix };
  }
}

const ELIGIBLE = {
  git: (a) => {
    const at = gitSubIndex(a);
    const rest = a.slice(at + 1);
    if (some(rest, /^--output/)) return false;
    if (a[at] === 'branch') return rest.every((x) => /^(-a|-r|-v|-vv|--all|--list)$/.test(x));
    return ['status', 'diff', 'log', 'show', 'fetch', 'ls-files', 'blame'].includes(a[at]);
  },
  mvn: (a) => {
    const goals = a.filter((x) => !x.startsWith('-'));
    return some(goals, /^(compile|test-compile|test|integration-test|package|verify|install|dependency:tree|dependency:list)$/)
      && !some(goals, /^deploy$|:deploy$|^release:|^spring-boot:run$|^quarkus:dev$|^exec:/);
  },
  gradle: (a) => some(a, /^(.*:)?(build|test|check|classes|testClasses|dependencies|assemble\w*|compile\w*|lint\w*)$/)
    && !some(a, /^(.*:)?(publish\w*|bootRun|run)$|^--continuous$|^-t$/),
  npm: (all) => {
    const a = all.slice(npmScope(all).at);
    return !isWatch(a) && (['test', 'ci', 'install', 'ls'].includes(a[0])
      || (a[0] === 'run' && /^(build|test|lint)/.test(a[1] || '') && !/watch|serve|dev/.test(a[1])));
  },
  ng: (a) => !isWatch(a) && (a[0] === 'build' || a[0] === 'lint'
    || (a[0] === 'test' && some(a, /^(--watch=false|--no-watch)$/))),
  jest: (a) => !isWatch(a),
  vitest: (a) => !isWatch(a) && (a[0] === 'run' || a.includes('--run')),
  tsc: (a) => !isWatch(a),
  eslint: () => true,
  prettier: (a) => some(a, /^(--check|-c|--list-different|-l)$/),
  pytest: (a) => !some(a, /^(--pdb|--trace|-s)$/),
  mypy: () => true,
  ruff: (a) => ['check', 'format'].includes(a[0]) && !isWatch(a),
  pip: (a) => ['install', 'list', 'show'].includes(a[0]),
  ls: (a) => !slash(a),
  tree: (a) => a.length === 0 || (a.length === 1 && /^[^-/]/.test(a[0]))
    || (a[0] === '-L' && /^\d+$/.test(a[1] || '') && (a.length === 2 || (a.length === 3 && /^[^-/]/.test(a[2])))),
  dir: (a) => {
    const names = a.filter((x) => !/^(\/(s|b|a|a:?-d))+$/i.test(x));
    const switches = a.filter((x) => !names.includes(x)).join('').toLowerCase();
    return /\/s/.test(switches) && /\/b/.test(switches) && names.length <= 1 && !names.some((n) => n.startsWith('/'));
  },
  findstr: (a) => some(a, /^(\/\w)*\/s(\/\w)*$/i),
  cat: (a) => a.length === 1 && /^[^-/]/.test(a[0]) && !/[*?]/.test(a[0]),
  find: (a) => !slash(a) && some(a, /^-(name|iname|type|path|maxdepth|mtime|size)$/)
    && !some(a, /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/),
  grep: (a) => some(a, /^-[a-zA-Z]*[rR]/),
  rg: () => true,
};

// Recognizes the tool behind wrappers such as "npx jest" or "python -m pytest".
// Returns its name and the number of words that the name replaces.
function toolName(words) {
  let used = 1;
  let name = words[0].toLowerCase().replace(/\.(cmd|bat|exe)$/, '').replace(/\//g, '\\');
  if (/^\.\\(mvnw|gradlew)$/.test(name)) name = name.slice(2);
  else if (/\\plugins\\maven\\lib\\maven3\\bin\\mvn$/.test(name)) name = 'mvn'; // Maven bundled with IntelliJ IDEA
  else if (/^(\.\\)?\.?venv\\scripts\\(python|pytest|mypy|pip)$/.test(name)) name = name.slice(name.lastIndexOf('\\') + 1);
  if (name === 'npx') {
    let at = 1;
    while (/^(-y|--yes|--no|--no-install)$/.test(words[at] || '')) at++;
    if (NPX_TOOLS.includes(words[at])) { name = words[at]; used = at + 1; }
  } else if (['python', 'python3', 'py'].includes(name) && words[1] === '-m' && PY_MODULES.includes(words[2])) { name = words[2]; used = 3; }
  name = { mvnw: 'mvn', gradlew: 'gradle', pip3: 'pip', type: 'cat' }[name] || name;
  return { name, used, known: Object.prototype.hasOwnProperty.call(ELIGIBLE, name) };
}

function rewriteSegment(segment) {
  const text = segment.replace(ENDINGS, '$1');
  const tokens = [...text.matchAll(/(?:"[^"]*"|[^\s"])+/g)]
    .map((m) => ({ value: m[0].replace(/"/g, ''), start: m.index, end: m.index + m[0].length }));
  const first = tokens.length > 1 && tokens[0].value.toLowerCase() === 'call' ? 1 : 0;
  const words = tokens.slice(first).map((t) => t.value);
  if (words.length === 0) return null;
  const { name, used, known } = toolName(words);
  const args = words.slice(used);
  if (!known || !ELIGIBLE[name](args)) return null;
  if (BATCH_TOOLS.includes(name) && text.includes('%')) return null;
  if (REPORT_TOOLS.includes(name) ? isJson(args) : /\|/.test(segment.slice(text.length))) return null;
  if (name === 'rg' && args.includes('--json')) return null;
  return `${text.slice(0, tokens[0].start)}ktk ${name}${text.slice(tokens[first + used - 1].end)}`;
}

// Returns the rewritten command, or null when the command must run unchanged.
function rewrite(command) {
  if (typeof command !== 'string' || !command.trim()) return null;
  const parts = split(command);
  if (!parts) return null;
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    const next = rewriteSegment(parts[i]);
    if (next !== null) { parts[i] = next; changed = true; }
  }
  return changed ? parts.join('') : null;
}
module.exports = { rewrite, split, toolName, gitSubIndex, npmScope, isWatch };
```

### src/spawn.js

Exports: `cmdLine`, `launch`, `Collector`. **Copy exactly:**

```js
const { spawn } = require('child_process');

// .cmd and .bat files cannot be spawned directly by Node, so they go through cmd.exe.
function cmdLine(exe, args) {
  for (const a of [exe, ...args]) {
    if (/["%\r\n\0]/.test(a)) throw new Error(`argument not supported for batch files: ${JSON.stringify(a)}`);
  }
  const quoted = [exe, ...args].map((a) => `"${a.replace(/(\\+)$/, '$1$1')}"`);
  return `"${quoted.join(' ')}"`;
}

function launch(exe, args, options) {
  const opts = { ...options, windowsHide: true };
  if (/\.(cmd|bat)$/i.test(exe)) {
    const shell = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';
    return spawn(shell, ['/d', '/s', '/c', cmdLine(exe, args)], { ...opts, windowsVerbatimArguments: true });
  }
  return spawn(exe, args, opts);
}

const HALF = 10 * 1024 * 1024;

// Keeps the first 10 MiB and at least the last 10 MiB of output, so the build result is never lost.
class Collector {
  constructor(half = HALF) { this.half = half; this.head = []; this.headSize = 0; this.tail = []; this.tailSize = 0; this.dropped = 0; }

  add(chunk) {
    if (this.headSize < this.half) { this.head.push(chunk); this.headSize += chunk.length; return; }
    this.tail.push(chunk);
    this.tailSize += chunk.length;
    while (this.tailSize - this.tail[0].length >= this.half) {
      const old = this.tail.shift();
      this.tailSize -= old.length;
      this.dropped += old.length;
    }
  }

  toBuffer() {
    const gap = this.dropped > 0 ? [Buffer.from(`\n[ktk: ${this.dropped} bytes dropped]\n`)] : [];
    return Buffer.concat([...this.head, ...gap, ...this.tail]);
  }
}
```

### src/context.js

Exports: `createContext`, `isFile`, `isDir`, `subdirs`, `readJson`, `loadConfig`, `which`, `gitRoot`, `unixTool`.

All functions that need the environment take `ctx` as first argument. They never read `process.env`, `process.cwd()` or `os.homedir()` directly. Only `createContext` does that.

| Function | Behavior |
|---|---|
| `createContext(overrides = {})` | Returns `{ env, home, cwd, dataDir }`. `env` = `overrides.env` or `process.env`. `home` = `overrides.home` or `os.homedir()`. `cwd` = `overrides.cwd` or `process.cwd()`. `dataDir` = `overrides.dataDir`, or `env.KTK_HOME`, or `path.join(home, '.ktk')` |
| `isFile(p)`, `isDir(p)` | Use `fs.statSync`. Return `false` on any error |
| `subdirs(dir)` | Full paths of the direct subfolders of `dir`, sorted descending with `b.localeCompare(a, 'en', { numeric: true })`. Returns `[]` when `dir` cannot be read |
| `readJson(file)` | File cannot be read: return `{}` silently. Remove a leading `\uFEFF`. Not valid JSON or not a plain object: write `ktk: ignoring <file>: <reason>\n` to stderr and return `{}` |
| `loadConfig(ctx)` | `user` = `readJson(dataDir/config.json)`, `project` = `readJson(cwd/.ktk.json)`. Return exactly `{ java, mode, shell, maven, jdks }`, where `shell` is `user.shell` when it is `cmd` or `other`, otherwise `null`, with `mode`: `project.mode`, otherwise `user.mode`, otherwise `filter`; for a value other than `filter` and `mask-only` write `ktk: ignoring mode "<value>"; use "filter" or "mask-only"\n` to stderr and use `filter`. `java`: `project.java` if set, otherwise `user.java`, converted with `Number`; `null` when missing or not a number. `maven`: `user.maven`, or `{}` when missing. `jdks`: `user.jdks`, or `{}` when missing |
| `which(ctx, name, dirs)` | For each folder in `dirs`, then for each extension in the order `.exe`, `.cmd`, `.bat`: return `path.join(dir, name + ext)` if it is a file. Otherwise `null`. Default for `dirs`: the PATH folders described below |
| `gitRoot(ctx)` | First existing candidate that contains the folder `usr\bin`: 1. two levels above `git.exe` found by `which` (`path.resolve(git, '..', '..')`), 2. three levels above it, 3. `<ProgramFiles>\Git`, 4. `<LOCALAPPDATA>\Programs\Git`. Otherwise `null` |
| `unixTool(ctx, name)` | `which(ctx, name, [<gitRoot>\usr\bin])`, or `null` when there is no Git root. Never search PATH, because `C:\Windows\System32\find.exe` is a different program |

PATH folders: split `ctx.env.PATH`, or `ctx.env.Path` when `PATH` is not set, at `path.delimiter`. Remove `"` and surrounding spaces. Remove empty entries, entries that are not absolute, and entries that match `/[\\/]Microsoft[\\/]WindowsApps[\\/]?$/i`.

### src/store.js

**Copy exactly** as the complete file:

```js
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MIB = 1024 * 1024;

function append(file, line, maxBytes) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > maxBytes) fs.rmSync(file);
    fs.appendFileSync(file, `${line}\n`);
  } catch { /* bookkeeping must never break a command */ }
}

const debugLog = (ctx, text) => append(path.join(ctx.dataDir, 'hook-debug.log'), text, MIB);
const recordStats = (ctx, entry) => append(path.join(ctx.dataDir, 'stats.jsonl'), JSON.stringify(entry), 5 * MIB);

// Saved outputs only help while the agent still works with them, so they expire quickly.
const MAX_AGE = 24 * 60 * 60 * 1000;
const MAX_OUTPUTS = 50;
const MAX_BYTES = 50 * MIB;

// The "m" in the name marks masked content. Unmasked files of earlier versions do not match and are deleted.
const logDir = (ctx) => path.join(ctx.dataDir, 'logs');
const OUTPUT_NAME = /^((\d+)-([a-z][a-z0-9]{3})-(m[0-9a-f]{12}))\.(raw|txt|tree)$/;

// Saved outputs, newest first: { base, time, id, hash, files: [names] }
function listOutputs(ctx) {
  let names;
  try { names = fs.readdirSync(logDir(ctx)); } catch { return []; }
  const outputs = new Map();
  for (const name of names) {
    const m = OUTPUT_NAME.exec(name);
    if (!m) continue;
    if (!outputs.has(m[1])) outputs.set(m[1], { base: m[1], time: Number(m[2]), id: m[3], hash: m[4], files: [] });
    outputs.get(m[1]).files.push(name);
  }
  return [...outputs.values()].sort((a, b) => b.time - a.time);
}

// Deletes outputs that are too old, too many or too large. The newest one always fits.
function pruneOutputs(ctx, now = Date.now(), maxBytes = MAX_BYTES) {
  try {
    const keep = new Set();
    let bytes = 0;
    listOutputs(ctx).forEach((o, i) => {
      bytes += o.files.reduce((sum, f) => sum + fs.statSync(path.join(logDir(ctx), f)).size, 0);
      if (now - o.time <= MAX_AGE && i < MAX_OUTPUTS && (i === 0 || bytes <= maxBytes)) o.files.forEach((f) => keep.add(f));
    });
    // Also removes files of earlier ktk versions.
    for (const name of fs.readdirSync(logDir(ctx))) {
      if (/^\d+-[\w-]+\.(log|raw|txt|tree)$/.test(name) && !keep.has(name)) fs.rmSync(path.join(logDir(ctx), name), { force: true });
    }
  } catch { /* no folder yet, or another ktk process is cleaning up */ }
}

function newId(used) {
  for (;;) {
    const id = String.fromCharCode(97 + Math.floor(Math.random() * 26)) + Math.random().toString(36).slice(2, 5).padEnd(3, '0');
    if (!used.has(id)) return id;
  }
}

// lines: complete filtered lines, or null when nothing of them is hidden.
// raw: unfiltered output, or null when the agent is not told about it.
// The same content is stored once and keeps its id. Returns the id, or null on failure.
function saveOutput(ctx, { lines, isTree, raw }) {
  try {
    fs.mkdirSync(logDir(ctx), { recursive: true });
    const text = lines && lines.join('\n');
    const hash = `m${crypto.createHash('sha256').update(JSON.stringify([text, Boolean(isTree)])).update(raw || '').digest('hex').slice(0, 12)}`;
    const outputs = listOutputs(ctx);
    const same = outputs.find((o) => o.hash === hash);
    const id = same ? same.id : newId(new Set(outputs.map((o) => o.id)));
    const base = path.join(logDir(ctx), `${Date.now()}-${id}-${hash}`);
    if (raw) fs.writeFileSync(`${base}.raw`, raw);
    if (lines) fs.writeFileSync(`${base}.${isTree ? 'tree' : 'txt'}`, text);
    if (same && !base.endsWith(same.base)) for (const f of same.files) fs.rmSync(path.join(logDir(ctx), f), { force: true });
    pruneOutputs(ctx);
    return id;
  } catch { return null; }
}

// Returns { text, isTree, isRaw }, or null. Without filtered lines, the raw output is returned.
function readOutput(ctx, id, wantsRaw) {
  pruneOutputs(ctx);
  const output = listOutputs(ctx).find((o) => o.id === id);
  if (!output) return null;
  const rawName = output.files.find((f) => f.endsWith('.raw'));
  const name = wantsRaw ? rawName : output.files.find((f) => f !== rawName) || rawName;
  if (!name) return { text: null };
  return { text: fs.readFileSync(path.join(logDir(ctx), name), 'utf8'), isTree: name.endsWith('.tree'), isRaw: name === rawName };
}

function readStats(ctx) {
  let text;
  try { text = fs.readFileSync(path.join(ctx.dataDir, 'stats.jsonl'), 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}
module.exports = { debugLog, recordStats, saveOutput, readOutput, pruneOutputs, readStats };
```

### src/java.js

Exports: `majorVersion`, `versionIn`, `requiredJava`, `jdkVersion`, `findJdks`, `javaEnv`, `buildEnv`, `findMaven`.

**Copy exactly:**

```js
const POM_PATTERNS = ['maven\\.compiler\\.release', 'java\\.version', 'maven\\.compiler\\.source', 'release', 'source']
  .map((tag) => new RegExp(`<${tag}>\\s*([\\d.]+)\\s*</`));
const GRADLE_PATTERNS = [
  /JavaLanguageVersion\.of\(\s*(\d+)/,
  /sourceCompatibility\s*=?\s*(?:JavaVersion\.VERSION_)?['"]?(\d+(?:[._]\d+)?)/,
];
const JDK_VENDOR_DIRS = ['Java', 'Eclipse Adoptium', 'Amazon Corretto', 'Microsoft', 'Zulu', 'BellSoft'];

// "1.8" -> 8, "1_8" -> 8, "17.0.2" -> 17, "abc" -> null
function majorVersion(value) {
  const m = /^(?:1[._])?(\d+)/.exec(String(value).trim());
  return m ? Number(m[1]) : null;
}
```

| Function | Behavior |
|---|---|
| `versionIn(pom, gradle)` | Test `pom` with each entry of `POM_PATTERNS` in order, then `gradle` with each entry of `GRADLE_PATTERNS` in order. Return `majorVersion(match[1])` of the first match, otherwise `null` |
| `requiredJava(cwd)` | Start with `dir = cwd` and repeat at most 4 times: read `pom.xml`, `build.gradle` and `build.gradle.kts` in `dir` (missing file = empty string, join the two Gradle files with `\n`). If `versionIn` returns a version, return it. If `dir` contains `.git` or has no parent, return `null`. Set `dir` to its parent. After the loop return `null` |
| `jdkVersion(home)` | `null` when `home\bin\javac.exe` is not a file. Otherwise read `home\release`, match `/JAVA_VERSION="([^"]+)"/` and return `majorVersion` of it. `null` on any error |
| `findJdks(ctx, cfg)` | Returns an object: major version to JDK folder. 1. Add each entry of `cfg.jdks` whose folder contains `bin\javac.exe`, key = `majorVersion(entry key)`. 2. For each root `<home>\.jdks`, then `<ProgramFiles>\<name>` for each name in `JDK_VENDOR_DIRS`: for each folder from `subdirs(root)`, add it when `jdkVersion` returns a version that is not in the object yet |
| `javaEnv(ctx, cfg, tool)` | `tool` is `'maven'` or `'gradle'`. 1. `wanted` = `cfg.java` when set, otherwise `requiredJava(ctx.cwd)`. 2. No `wanted`: return `{}`. 3. `tool` is `'gradle'`, `JAVA_HOME` is set and `cfg.java` is not set: return `{}`. 4. `JAVA_HOME` is set and `jdkVersion(JAVA_HOME) === wanted`: return `{}`. 5. Return `{ JAVA_HOME: <folder> }` when `findJdks` has `wanted`, otherwise `{}` |
| `findMaven(ctx, cfg)` | Returns `{ exe, source }` or `null`. In each Maven home the executable is `bin\mvn.cmd`. 1. `cfg.maven.home` is set: return it with source `config`. If the executable is missing, throw `Error('maven.home in config.json has no bin\\mvn.cmd: ' + home)`. 2. For each IntelliJ folder: Maven home is `<folder>\plugins\maven\lib\maven3`, source `IntelliJ`. 3. `MAVEN_HOME`, source `MAVEN_HOME`. 4. `which(ctx, 'mvn')`, source `PATH`. 5. `null` |

`buildEnv`, **copy exactly:**

```js
// Older JDKs print with the Windows code page, which breaks Vietnamese text.
// These options change only the console encoding, not how source files are read.
const UTF8_CONSOLE = '-Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Dsun.stdout.encoding=UTF-8 -Dsun.stderr.encoding=UTF-8';

function buildEnv(ctx, cfg, tool) {
  const key = tool === 'maven' ? 'MAVEN_OPTS' : 'GRADLE_OPTS';
  return { ...javaEnv(ctx, cfg, tool), [key]: `${UTF8_CONSOLE} ${ctx.env[key] || ''}`.trim() };
}
```

IntelliJ folders, in this order: folders from `subdirs(<ProgramFiles>\JetBrains)`, then from `subdirs(<LOCALAPPDATA>\Programs)`, both only when the folder name matches `/idea/i`. Then for each folder in `subdirs(<LOCALAPPDATA>\JetBrains\Toolbox\apps)` whose name matches `/idea/i`: all folders two levels below it. Skip a root when its environment variable is not set.

### src/tools.js

Export: `createTools(ctx, cfg)`. It returns the object below. When an executable is missing, every member except `nodeBin` throws `Error('<name> not found; run "ktk doctor"')`.

| Member | Behavior |
|---|---|
| `path(name)` | `which(ctx, name)` |
| `unix(name)` | `unixTool(ctx, name)`. Name in the error: `<name> (Git for Windows)` |
| `maven()` | `findMaven(ctx, cfg).exe`. Name in the error: `Maven` |
| `mavenSettings` | `cfg.maven.settings`, or `null` when missing (a value, not a function) |
| `buildEnv(tool)` | `buildEnv(ctx, cfg, tool)` from `java.js` |
| `npmScript(name, prefix = '')` | The text of `scripts[name]` in `package.json` of the folder `path.resolve(cwd, prefix)`, or `''` |
| `nodeBin(name)` | From `ctx.cwd` up to the drive root: `which(ctx, name, [<dir>\node_modules\.bin])`. First hit wins. Otherwise `which(ctx, name)`. Returns `null` when nothing is found, and does not throw |
| `python()` | `python` in the `Scripts` folder of the first match of `<cwd>\.venv`, `<cwd>\venv`, `VIRTUAL_ENV`. Otherwise `which` for `python`, then for `py` |
| `gradle()` | `<cwd>\gradlew.bat` when it is a file, otherwise `which(ctx, 'gradle')`. Name in the error: `gradle` |

### src/plan.js

**Copy exactly** as the complete file:

```js
'use strict';
const { gitSubIndex, npmScope, isWatch } = require('./rewrite');

const MVN_LIVE = /^(spring-boot:run|quarkus:dev|exec:.*)$/;
const GRADLE_LIVE = /^(.*:)?(bootRun|run)$|^--continuous$|^-t$/;
const NO_WATCH = /^(--watch=false|--no-watch)$/;
const LOG_HAS_FORMAT = /^(--pretty|--format|--oneline|--patch|--stat|-p$|--graph|--name-)/;
const LOG_HAS_LIMIT = /^(-n|-\d|--max-count|--since|--after)/;

// script: name of the npm script. text: script content plus extra arguments.
function isLiveScript(script, text) {
  return /^(start|serve|dev|watch)/.test(script)
    || /--watch(?!=false)|\bng serve\b|\bnodemon\b|\bwebpack serve\b/.test(text)
    || (/\bng test\b/.test(text) && !/--watch=false|--no-watch/.test(text))
    || (/\bvitest\b/.test(text) && !/\bvitest run\b|--run\b/.test(text));
}

// Prints file names such as "tiếng Việt.txt" readable instead of as octal codes.
const READABLE_NAMES = ['-c', 'core.quotepath=false'];

function planGit(args, tools, maskOnly) {
  const plan = maskOnly ? { args, filter: 'generic' } : planGitCommand(args);
  return { exe: tools.path('git'), ...plan, args: [...READABLE_NAMES, ...plan.args] };
}

function planGitCommand(args) {
  const at = gitSubIndex(args);
  const head = args.slice(0, at + 1);
  const rest = args.slice(at + 1);
  if (args[at] === 'status' && rest.length === 0) return { args: [...head, '--porcelain=v1', '--branch'], filter: 'gitStatus' };
  if (args[at] === 'log') {
    const extra = [];
    if (!rest.some((a) => LOG_HAS_FORMAT.test(a))) extra.push('--pretty=format:%h %ad %an: %s', '--date=short');
    if (!rest.some((a) => LOG_HAS_LIMIT.test(a))) extra.push('--max-count=20');
    return { args: [...head, ...extra, ...rest], filter: rest.some((a) => /^(-p|--patch)$/.test(a)) ? 'gitDiff' : 'gitLog' };
  }
  if (args[at] === 'ls-files' && !rest.some((a) => /^(-s|--stage|-z|-t|-v|--format.*|--eol)$/.test(a))) return { args, filter: 'paths' };
  if (args[at] === 'diff' && rest.includes('--name-only')) return { args, filter: 'paths' };
  if (args[at] === 'show' && rest.some((a) => /^[^-].*:./.test(a))) return { args, filter: 'content' };
  if (args[at] === 'blame') return { args, filter: 'content' };
  if (args[at] === 'diff' || args[at] === 'show') return { args, filter: 'gitDiff' };
  return { args, filter: 'generic' };
}

function planNpm(all, tools) {
  const exe = tools.path('npm');
  const { at, prefix } = npmScope(all);
  const args = all.slice(at);
  const script = args[0] === 'run' ? args[1] || '' : (args[0] === 'test' || args[0] === 'start' ? args[0] : '');
  if (!script) return { exe, args: all, filter: args[0] === 'ls' ? 'generic' : 'npm' };
  const text = `${tools.npmScript(script, prefix)} ${args.slice(1).join(' ')}`;
  const live = isLiveScript(script, text);
  let filter = 'npm';
  if (/test/.test(script)) filter = 'jsTest';
  else if (/build/.test(script)) filter = 'ngBuild';
  else if (/lint/.test(script)) filter = 'lint';
  return { exe, args: all, filter, live };
}

// Uses the installed tool. Without one, npx behaves as if ktk was not involved.
function nodeTool(name, args, tools) {
  const exe = tools.nodeBin(name);
  return exe ? { exe, args } : { exe: tools.path('npx'), args: [name, ...args] };
}

// Folders that never contain source code. "target" and "build" are not here: they can be Java packages.
const NEVER_SOURCE = ['.git', 'node_modules', '.gradle', '.angular', '__pycache__', '.venv'];

// Skips these folders, unless the search names them.
function grepExcludes(args) {
  const named = args.flatMap((a) => a.split(/[\\/]/));
  return NEVER_SOURCE.filter((dir) => !named.includes(dir)).map((dir) => `--exclude-dir=${dir}`);
}

// grep -l, grep -rl, rg -l and similar print file names only.
const listsFiles = (args) => args.some((a) => /^-[a-zA-Z]*[lL]$|^-[lL][a-zA-Z]*$|^--files-with(out)?-match(es)?$/.test(a));

// maskOnly: the tool gets the original arguments, because its output is printed completely.
function plan(name, args, tools, maskOnly = false) {
  const noglob = { MSYS: 'noglob' };
  const utf8 = { PYTHONIOENCODING: 'utf-8' };
  switch (name) {
    case 'git': return planGit(args, tools, maskOnly);
    case 'mvn': return {
      exe: tools.maven(),
      args: ['-B', '-Dstyle.color=never', ...(tools.mavenSettings ? ['-s', tools.mavenSettings] : []), ...args],
      filter: 'maven', env: tools.buildEnv('maven'),
      live: args.some((a) => MVN_LIVE.test(a)),
    };
    case 'gradle': return {
      exe: tools.gradle(), args: ['--console=plain', ...args], filter: 'gradle', env: tools.buildEnv('gradle'),
      live: args.some((a) => GRADLE_LIVE.test(a)),
    };
    case 'npm': return planNpm(args, tools);
    case 'ng': return {
      ...nodeTool('ng', args, tools), filter: args[0] === 'test' ? 'jsTest' : args[0] === 'lint' ? 'lint' : 'ngBuild',
      live: args[0] === 'serve' || isWatch(args) || (args[0] === 'test' && !args.some((a) => NO_WATCH.test(a))),
    };
    case 'jest': return { ...nodeTool('jest', args, tools), filter: 'jsTest', live: isWatch(args) };
    case 'vitest': return { ...nodeTool('vitest', args, tools), filter: 'jsTest', live: isWatch(args) || !(args[0] === 'run' || args.includes('--run')) };
    case 'tsc': case 'eslint': case 'prettier': return { ...nodeTool(name, args, tools), filter: 'lint', live: name === 'tsc' && isWatch(args) };
    case 'pytest': return { exe: tools.python(), args: ['-m', 'pytest', ...args], filter: 'pytest', env: utf8 };
    case 'mypy': return { exe: tools.python(), args: ['-m', 'mypy', ...args], filter: 'lint', env: utf8 };
    case 'pip': return { exe: tools.python(), args: ['-m', 'pip', ...args], filter: 'pip', env: utf8 };
    case 'ruff': return { exe: tools.path('ruff'), args, filter: 'lint', live: isWatch(args) };
    case 'ls': return { exe: tools.unix('ls'), args, filter: 'ls' };
    case 'find': return { exe: tools.unix('find'), args, filter: 'paths', env: noglob };
    case 'grep': return { exe: tools.unix('grep'), args: [...(maskOnly ? [] : grepExcludes(args)), ...args], filter: listsFiles(args) ? 'paths' : 'search', env: noglob };
    case 'findstr': return { exe: tools.path('findstr'), args, filter: args.some((a) => /^(\/\w)*\/m(\/\w)*$/i.test(a)) ? 'paths' : 'search' };
    case 'rg': return { exe: tools.path('rg'), args: ['--line-number', '--no-heading', '--color=never', ...args], filter: args.includes('--files') || listsFiles(args) ? 'paths' : 'search' };
    default: throw new Error(`unsupported command "${name}"; use "ktk raw ${name} ..."`);
  }
}
module.exports = { plan };
```

### src/native.js

**Copy exactly** as the complete file:

```js
'use strict';
const fs = require('fs');
const path = require('path');
const { toLines, finish, clip, limit } = require('./text');
const { NOISE_DIRS, isNoise, showPaths } = require('./paths');

// Name of the only entry when it is a normal folder, otherwise null.
function onlyFolder(dir) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries.length === 1 && entries[0].isDirectory() && !NOISE_DIRS.includes(entries[0].name) ? entries[0].name : null;
  } catch { return null; }
}

// all: print everything, used in the mode "mask-only".
function tree(cwd, args, mask, all = false) {
  const hasDepth = args[0] === '-L';
  const depth = hasDepth ? Number(args[1]) : 3;
  const root = (hasDepth ? args[2] : args[0]) || '.';
  const base = path.resolve(cwd, root);
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) throw new Error(`not a directory: ${root}`);
  const out = [root];
  const hidden = new Set();
  const walk = (dir, level) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (out.length > 5000) return;
      const isDir = e.isDirectory();
      if (isDir && NOISE_DIRS.includes(e.name)) { hidden.add(e.name); continue; }
      let label = e.name;
      let target = path.join(dir, e.name);
      // A folder that only contains one folder shares its line and does not count as a level.
      for (let only = isDir && onlyFolder(target); only; only = onlyFolder(target)) {
        label += `/${only}`;
        target = path.join(target, only);
      }
      out.push(`${'  '.repeat(level)}${label}${isDir ? '/' : ''}`);
      if (isDir && level < depth) walk(target, level + 1);
    }
  };
  walk(base, 1);
  const res = finish(out, all ? Infinity : 400);
  if (hidden.size) res.text += `\n[ktk: hidden folders: ${[...hidden].sort().join(', ')}]`;
  return { ...res, isTree: true, code: 0, rawBytes: Buffer.byteLength(out.join('\n')) };
}

const isSwitch = (arg) => /^(\/(s|b|a|a:?-d))+$/i.test(arg);

// "dir /s /b [folder\\][pattern]": lists matching files below a folder. Same names as cmd.exe, shorter output.
function dir(cwd, args, mask, all = false) {
  const target = args.find((a) => !isSwitch(a)) || '.';
  const filesOnly = args.some((a) => /-d/i.test(a) && isSwitch(a));
  const full = path.resolve(cwd, target.replace(/\\/g, path.sep));
  const isFolder = fs.existsSync(full) && fs.statSync(full).isDirectory();
  const base = isFolder ? full : path.dirname(full);
  const pattern = isFolder || path.basename(full) === '*.*' ? '*' : path.basename(full);
  const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  const found = [];
  const showNoise = all || isNoise(target);
  const hidden = new Set();
  const walk = (folder) => {
    let entries;
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (found.length >= 50000) return;
      const isDir = e.isDirectory();
      if (isDir && !showNoise && NOISE_DIRS.includes(e.name)) { hidden.add(e.name); continue; }
      const file = path.join(folder, e.name);
      if (regex.test(e.name) && !(isDir && filesOnly)) found.push(isDir ? `${file}${path.sep}` : file);
      if (isDir) walk(file);
    }
  };
  walk(base);
  const inside = base === cwd || base.startsWith(cwd + path.sep);
  if (all && found.length) return { text: found.join('\n'), code: 0, rawBytes: Buffer.byteLength(found.join('\r\n')) };
  const res = showPaths(found.map((f) => (inside ? f.slice(cwd.length + 1) : f)));
  const notes = [];
  if (found.length === 0) notes.push('File Not Found');
  if (res.isTree) notes.push(`[ktk: ${found.length} paths as a tree]`);
  if (hidden.size) notes.push(`[ktk: skipped folders: ${[...hidden].sort().join(', ')}]`);
  return {
    ...res, text: [res.text, ...notes].filter(Boolean).join('\n'),
    code: found.length > 0 ? 0 : 1, rawBytes: Buffer.byteLength(found.join('\r\n')),
  };
}

// Windows tools often save UTF-16. Returns null for binary data.
function decode(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  if (data[0] === 0xfe && data[1] === 0xff) return Buffer.from(data.subarray(2, 2 + 2 * Math.floor((data.length - 2) / 2))).swap16().toString('utf16le');
  if (data.subarray(0, 8000).includes(0)) return null;
  return data.toString('utf8').replace(/^\uFEFF/, '');
}

const PAGE = 400;

// "121-640" -> [121, 640], "121" -> [121, last]. Returns null when the text is not a range.
function parseRange(text, last) {
  const m = /^(\d+)(?:-(\d+))?$/.exec(text || '');
  if (!m) return null;
  const from = Math.max(1, Number(m[1]));
  return [from, Math.min(last, m[2] ? Number(m[2]) : last)];
}

// Prints at most PAGE lines of a range. command(from, to) builds the command for the next page.
function page(lines, range, command) {
  const [from, wanted] = range;
  if (from > lines.length || wanted < from) throw new Error(`no such lines; there are ${lines.length} lines`);
  const to = Math.min(wanted, from + PAGE - 1);
  const text = lines.slice(from - 1, to).map((l) => (l.length > 2000 ? `${l.slice(0, 2000)}…` : l)).join('\n');
  const next = to < wanted ? `; next: ${command(to + 1, wanted)}` : '';
  return `${text}\n[ktk: lines ${from}-${to} of ${lines.length}${next}]`;
}

// mask runs on the whole file, because a private key spans several lines.
function cat(cwd, args, mask = (t) => t, all = false) {
  const usage = 'usage: ktk cat <file> [<from>-<to>]';
  if (args.length < 1 || args.length > 2) throw new Error(usage);
  let data;
  try { data = fs.readFileSync(path.resolve(cwd, args[0])); } catch (e) { throw new Error(`cannot read ${args[0]}: ${e.code}`); }
  const content = decode(data);
  if (content === null) return { rawBytes: data.length, code: 0, text: `[binary file, ${data.length} bytes]` };
  const lines = toLines(mask(content));
  if (lines[lines.length - 1] === '') lines.pop();
  const command = (from, to) => `ktk cat ${/\s/.test(args[0]) ? `"${args[0]}"` : args[0]} ${from}-${to}`;
  if (args.length === 2) {
    const range = parseRange(args[1], lines.length);
    if (!range) throw new Error(usage);
    return { rawBytes: 0, code: 0, text: page(lines, range, command) };
  }
  // Reads from the start, like a file viewer: the rest follows on the next page.
  let { text, hidden } = clip(lines, limit(lines.map(() => true), all ? Infinity : PAGE, true), all ? Infinity : 2000);
  if (hidden.length > 0) text += `\n[ktk: lines ${hidden[0][0]}-${hidden[0][1]} of ${lines.length} hidden; show them: ${command(...hidden[0])}]`;
  return { rawBytes: data.length, code: 0, text };
}
module.exports = { tree, dir, cat, isSwitch, parseRange, page };
```

### src/mask.js

Finds sensitive data and replaces it with `[MASKED:<type>]`. Types: `password`, `secret`, `phone`, `email`, `address`, `name`, `id`, `account`, `birthday`, and the types in `masking.json`.

Order of work: XML elements, quoted name and value pairs, named fields, known values from environment variables and `.env` files, fixed patterns, company patterns. The number of lines does not change.

**Copy exactly** as the complete file:

```js
'use strict';
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

// Words that end the name of a sensitive field, such as "password" in DB_PASSWORD or dbPassword.
// Names are compared in lower case with single spaces: "phoneNumber" and "PHONE_NUMBER" become "phone number".
const KEYS = {
  password: ['password', 'passwd', 'pwd', 'pw', 'passphrase', 'passcode', 'db pass', 'user pass', 'mat khau', 'matkhau', 'mật khẩu', 'pin', 'pin code', 'otp', 'otp code'],
  secret: ['secret', 'secret key', 'token', 'api key', 'apikey', 'access key', 'access key id', 'private key', 'encryption key', 'signing key', 'credential', 'credentials', 'authorization', 'cookie', 'set cookie', 'session id', 'jsessionid'],
  phone: ['phone', 'phone number', 'phone no', 'mobile', 'mobile number', 'mobile no', 'telephone', 'msisdn', 'sdt', 'so dien thoai', 'số điện thoại', 'sđt', 'điện thoại'],
  email: ['email', 'email address', 'mail address', 'e mail'],
  address: ['address', 'address line', 'street', 'dia chi', 'diachi', 'địa chỉ'],
  name: ['full name', 'fullname', 'customer name', 'first name', 'last name', 'holder name', 'account name', 'card holder', 'cardholder', 'ho ten', 'hoten', 'họ tên', 'họ và tên'],
  id: ['cccd', 'cmnd', 'cmt', 'national id', 'citizen id', 'identity number', 'identity no', 'id card', 'id number', 'id no', 'passport', 'passport number', 'passport no', 'tax code', 'tax id', 'ma so thue', 'mã số thuế'],
  account: ['account number', 'account no', 'account num', 'bank account', 'so tai khoan', 'số tài khoản', 'stk', 'iban', 'card number', 'card no', 'cardno', 'pan', 'cvv', 'cvc'],
  birthday: ['dob', 'date of birth', 'birth date', 'birthday', 'birthdate', 'ngay sinh', 'ngày sinh'],
};
// Short names that also have harmless meanings: only a number is masked.
const NUMERIC_ONLY = ['pin', 'pin code', 'otp', 'otp code', 'pan', 'cvv', 'cvc', 'id no', 'id number'];
// "server.address" or "ip address" are not postal addresses.
const TECHNICAL_ADDRESS = /(^| )(ip|ipv4|ipv6|mac|server|bind|bound|listen|remote|local|inet|socket|host|memory|base|broker|bootstrap|cluster|node|contract|web) address$/;

const PATTERNS = [
  ['secret', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$(?![\s\S]))/g],
  ['secret', /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g],
  ['secret', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bgh[pousr]_\w{30,}|\bgithub_pat_\w{30,}|\bglpat-[\w-]{18,}|\bxox[abprs]-[\w-]{10,}|\bsk-[\w-]{20,}|\bAIza[\w-]{35}/g],
  ['secret', /(?<=\b(?:Bearer|Basic) )(?=[\w+/.~-]*[\d+/=.~])[\w+/.~-]{12,}=*/g],
  ['password', /(?<=\b[a-z][a-z\d+.-]{0,30}:\/\/[^\s:/@"']{0,100}:)[^\s/@"']+(?=@)/gi],
  ['email', /(?<![\w.%+-])(?!git@)[\w.%+-]{1,64}@(?:[a-z\d-]{1,63}\.){1,5}[a-z]{2,15}\b(?!\/)/gi],
  ['phone', /(?<![\w.+/-])(?:\+84|84|0)[ .-]?(?:3|5|7|8|9)\d(?:[ .-]?\d){7}(?![\w-]|\.\d)/g, (v) => !/^0[ .-]/.test(v)],
  ['account', /(?<![\w.-])(?:\d[ -]?){14,18}\d(?![\w-]|\.\d)/g, isCard],
  ['address', /(?:(?<![\p{L}\d])\d[\d\p{L}/-]*,?\s+)?(?:(?<!\p{L})(?:đường|phố|ngõ|ngách|hẻm|thôn|ấp|tổ|phường|xã|thị trấn|quận|huyện)[ \t]+[\p{L}\d .]{1,40},?[ \t]*){2,}(?:(?:tp|tỉnh|thành phố)\.?[ \t]*[\p{L} .]{2,30})?/giu],
];

function isCard(value) {
  const digits = value.replace(/\D/g, '');
  if (!/^(4\d{15}|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|35\d{14}|6\d{15}|9704\d{12}(\d{3})?)$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

const words = (name) => name
  .replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .replace(/[^\p{L}\d]+/gu, ' ').trim().toLowerCase();

function buildKeys(extra) {
  const map = new Map();
  for (const source of [KEYS, extra]) for (const [type, names] of Object.entries(source)) for (const n of names) map.set(words(n), type);
  return map;
}

// Returns the type of a field name, or null.
function classify(name, keys) {
  const all = words(name).replace(/( (\d+|prod|uat|sit|dev|test|default|old|new|value|hash|encrypted))+$/, '').split(' ');
  if (TECHNICAL_ADDRESS.test(all.join(' '))) return null;
  for (let n = Math.min(4, all.length); n > 0; n--) {
    const tail = all.slice(-n).join(' ');
    if (keys.has(tail)) return { type: keys.get(tail), numeric: NUMERIC_ONLY.includes(tail) };
  }
  return null;
}

const PLACEHOLDER = /^(\$\{[^}]*\}|\$\w+|\$\(.*|#\{.*|%\w+%|\{\{.*|@[\w.]+@|<[\w -]+>|\*+|x{3,}|\[MASKED.*|null|nil|none|undefined|true|false|)$/i;
const TYPE_NAME = /^(string|number|boolean|any|unknown|str|int|long|char\[\]|text|varchar.*|optional.*|list<.*|required|@\w+.*)$/i;

// Decides whether an unquoted value is program code instead of data.
function isCode(name, value, after, before) {
  // const token = other.value (a literal is not code)
  if (/(^|[\s(])(const|let|var|final|return)\s[^=]*$|[\w)]\.$/.test(before) && /^[A-Za-z_$(/`!][^\s]*(\s|$|[.(])/.test(value) && !/\d/.test(value.split(/[\s.(]/)[0])) return true;
  if (/^(=>|>)/.test(value)) return true;
  if (TYPE_NAME.test(value) || /^(string|number|boolean|any|&\w+)\b *(\||=>|\)|$)/.test(value)) return true;
  if (/^(\{|\[|\(|\/\^)$|^(\{|\[|\() |^\(.*=>|^\/\^.*\/\w*$|^\/.*\/\w*$/.test(value)) return true; // object, list, function, regular expression
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/.test(value) && /^(,\s*$|\s*\|)/.test(after)) return true; // token: node.value,
  if (/^(this\.|self\.|new |await |return |void |function\b|process\.env|System\.|os\.)/.test(value)) return true;
  if (/^[A-Za-z_$][\w$.]*(\(|\[|<|\?\.|::)/.test(value + after)) return true; // getPassword(), map[key]
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(value) && /^\s*(;|\+|\?|&&|\|\||=>|\{)/.test(after)) return true;
  return words(value) === words(name) || words(value).endsWith(` ${words(name)}`) || words(name).endsWith(` ${words(value)}`);
}

// <name><separator><value>, for key=value, YAML, JSON, Java and TypeScript literals, and command options.
const FIELD = /(?<![\p{L}\d_$.-])(-D|--?|)(["']?)((?:mật khẩu|số điện thoại|điện thoại|địa chỉ|họ và tên|họ tên|ngày sinh|số tài khoản|mã số thuế|[\p{L}_][\p{L}\d_]*(?:[.-][\p{L}\d_]+)*|(?:full|first|last|customer|phone|mobile|account|card|tax|passport|identity) (?:name|number|no|code)|date of birth))(\\?["']?\]?)([ \t]*(?:=>|->|:=|[=:])[ \t]*|[ \t]+)(?=[^\s=:])/giu;
const WINDOW = 4096; // characters of a line that are examined at once, so that very long lines stay fast

function maskFields(text, keys, hit) {
  let out = '';
  let last = 0;
  let lineEnd = -1;
  FIELD.lastIndex = 0;
  for (let m = FIELD.exec(text); m; m = FIELD.exec(text)) {
    const [all, dash, , name, , sep] = m;
    const spaceOnly = !/[=:>]/.test(sep);
    const arrow = sep.includes('=>') && !/^\\?["']/.test(text.slice(m.index + all.length, m.index + all.length + 2)); // token => token.value
    // "Unexpected token: x" is a compiler message.
    const kind = /(unexpected|illegal|invalid|expected) $/i.test(text.slice(Math.max(0, m.index - 12), m.index)) ? null : classify(name, keys);
    // "--password value" and "CCCD 0123..." have no separator; other words need one.
    // lastSignificantToken = "}" is a parser token: a quoted secret has letters or digits.
    if (!kind || arrow || (spaceOnly && !(dash.startsWith('--') || (kind.type === 'id' && /^\d/.test(text.slice(m.index + all.length)))))) {
      FIELD.lastIndex = m.index + Math.max(1, all.length - sep.length);
      continue;
    }
    const start = m.index + all.length;
    if (lineEnd < start) lineEnd = text.indexOf('\n', start) < 0 ? text.length : text.indexOf('\n', start);
    const rest = text.slice(start, Math.min(lineEnd, start + WINDOW));
    const quote = /^(\\?["'`])/.exec(rest);
    let from = 0;
    let length;
    const before = text.slice(Math.max(0, m.index - 300), m.index).replace(/^[\s\S]*\n/, '');
    let config = false; // a line such as "DB_PASSWORD=value", which is never program code
    if (quote) {
      from = quote[1].length;
      const body = rest.slice(from);
      const end = quote[1].length === 2 ? body.indexOf(quote[1]) : new RegExp(`(?<!\\\\)${quote[1]}`).exec(body)?.index ?? -1;
      length = end < 0 ? body.length : end;
    } else {
      const alone = /^(.*:\d+:)?(\d+:)?[ \t+-]*(export |set |\[\w+\] )*$/i.test(before) && !dash;
      config = alone && sep === '=' && !/[,;({]\s*$/.test(rest);
      const free = ['address', 'name', 'birthday'].includes(kind.type) || /^(authorization|cookie|set cookie)$/.test(words(name));
      if (spaceOnly) length = /^\S*?(?=[,;)]?(\s|$))/.exec(rest)[0].length;
      else if (kind.numeric) length = /^\d*/.exec(rest)[0].length;
      else if (alone && !/;\s*$/.test(rest)) length = rest.replace(/\s+(#|\/\/).*$/, '').replace(/[ \t]+[\w.-]+=\S.*$/, '').trimEnd().length;
      else if (free) length = /^.*?(?=[ \t]*[,;|&][ \t]*["']?[\p{L}_][\p{L}\d_.-]*["']?[ \t]*[=:]|[)}\]"<]|;?\s*$)/u.exec(rest)[0].length;
      else length = /^[^\s,;)}\]&"'<|]*/.exec(rest)[0].length;
    }
    const value = rest.slice(from, from + length);
    if (from + length === rest.length) length = lineEnd - start - from; // also hides what is behind the window
    const after = rest.slice(from + length, from + length + 200);
    const skip = PLACEHOLDER.test(quote ? value : value.replace(/,$/, '')) || (kind.numeric && !/^\d[\d -]*$/.test(value)) || (!quote && !config && isCode(name, value.replace(/,$/, ''), value.endsWith(',') ? ',' : after, before))
      || (kind.type === 'secret' && quote && !/[\p{L}\d]/u.test(value))
      || (kind.type === 'address' && /^(\/|https?:|[\d.:]+$|\[|localhost|0x)/.test(value));
    if (!skip) {
      out += text.slice(last, start + from) + hit(kind.type);
      last = start + from + length;
    }
    FIELD.lastIndex = Math.max(start + from + (skip ? 0 : length), m.index + 1);
  }
  return out + text.slice(last);
}

// put("password", "value"), name="password" value="value", and the same with single quotes
const PAIR = /(["'])([\p{L}_][\p{L}\d_.-]{1,60})\1((?:,[ \t]*|[ \t]+(?:value|content)[ \t]*=[ \t]*))(["'])([^"'\n]+)(?=\4)/gu;

function maskPairs(text, keys, hit) {
  return text.replace(PAIR, (all, q, name, sep, quote, value) => {
    const kind = classify(name, keys);
    // ["phone", "email"] is a list of names.
    if (!kind || PLACEHOLDER.test(value) || TYPE_NAME.test(value) || classify(value, keys) || (kind.numeric && !/^\d+$/.test(value))) return all;
    if (sep.startsWith(',') && /^[a-z]+$/i.test(value)) return all; // ("password", "required")
    return `${q}${name}${q}${sep}${quote}${hit(kind.type)}`;
  });
}

// <password>value</password>
const XML_FIELD = /(<([\w.-]+)(?:\s[^<>]*)?>)([^<>]+)(?=<\/\2>)/g;

function maskXml(text, keys, hit) {
  return text.replace(XML_FIELD, (all, open, name, value) => {
    const kind = classify(name, keys);
    if (!kind || PLACEHOLDER.test(value.trim()) || (kind.numeric && !/^\d+$/.test(value.trim()))) return all;
    return open + hit(kind.type) + '\n'.repeat(value.split('\n').length - 1);
  });
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Reads KEY=value lines of an .env file.
function envFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return [...text.matchAll(/^\s*(?:export\s+)?([\w.]+)\s*=\s*(.*?)\s*$/gm)].map((m) => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')]);
}

// Values of sensitive environment variables and .env entries. They are masked wherever they appear.
function secretValues(ctx, keys) {
  let files = [];
  try { files = fs.readdirSync(ctx.cwd).filter((n) => /^\.env(\.|$)/.test(n)); } catch { /* no folder */ }
  const entries = [...Object.entries(ctx.env), ...files.flatMap((n) => envFile(path.join(ctx.cwd, n)))];
  const values = new Map();
  for (const [name, value] of entries) {
    const kind = classify(name, keys);
    if (!kind || !value || value.length < 6 || PLACEHOLDER.test(value)) continue;
    if (/^[a-z]+$/i.test(value) && value.length < 12) continue; // "postgres" would also hide harmless text
    values.set(value, kind.type);
  }
  return [...values].sort((a, b) => b[0].length - a[0].length);
}

// Additional company rules from masking.json. They can only add rules. An invalid file stops ktk,
// because running with missing rules could show sensitive data.
function loadRules(ctx) {
  const file = path.join(ctx.dataDir, 'masking.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { keys: {}, patterns: [] };
    throw new Error(`cannot read ${file}: ${e.code}`);
  }
  try {
    const { keys = {}, patterns = [] } = JSON.parse(text.replace(/^\uFEFF/, ''));
    const valid = (type) => { if (typeof type !== 'string' || !/^[a-z][a-z-]*$/.test(type)) throw new Error(`invalid type "${type}"`); return type; };
    for (const [type, names] of Object.entries(keys)) {
      valid(type);
      if (!Array.isArray(names) || !names.every((n) => typeof n === 'string' && words(n))) throw new Error(`keys.${type} must be a list of names`);
    }
    return {
      keys,
      patterns: patterns.map(({ type, regex, ignoreCase }) => {
        const re = new RegExp(regex, ignoreCase ? 'giu' : 'gu');
        if (typeof regex !== 'string' || re.test('')) throw new Error(`pattern for "${type}" is missing or matches empty text`);
        return [valid(type), new RegExp(re.source, re.flags)];
      }),
    };
  } catch (e) { throw new Error(`invalid ${file}: ${e.message}; no command is run without the masking rules`); }
}

// Counts the masked values in the text that is shown.
function countMasked(text, counts = new Map()) {
  for (const [, type] of text.matchAll(/\[MASKED:([a-z-]+)\]/g)) counts.set(type, (counts.get(type) || 0) + 1);
  return counts;
}

// One short line for the agent, or ''.
const notice = (counts) => (counts.size ? `[ktk: masked ${[...counts].map(([type, n]) => `${type} x${n}`).join(', ')}]` : '');

// Adds the notice to a finished output.
function withNotice(text) {
  const line = notice(countMasked(text));
  return line ? `${text}\n${line}` : text;
}

// mask(text) replaces sensitive data with [MASKED:<type>] and keeps the number of lines.
function createMasker(ctx) {
  const rules = loadRules(ctx);
  const keys = buildKeys(rules.keys);
  const values = secretValues(ctx, keys);
  const valueTypes = new Map(values);
  const valueRegex = values.length ? new RegExp(values.map(([v]) => escape(v)).join('|'), 'g') : null;
  const hit = (type) => `[MASKED:${type}]`;
  const mask = (text) => {
    let out = maskFields(maskPairs(maskXml(text, keys, hit), keys, hit), keys, hit);
    if (valueRegex) out = out.replace(valueRegex, (v) => hit(valueTypes.get(v)));
    for (const [type, regex, check] of [...PATTERNS, ...rules.patterns]) {
      out = out.replace(regex, (v) => {
        if (check && !check(v)) return v;
        return hit(type) + '\n'.repeat(v.split('\n').length - 1) + (/\s$/.test(v) && !v.includes('\n') ? ' ' : '');
      });
    }
    return out;
  };
  return { mask, ruleCount: Object.keys(rules.keys).length + rules.patterns.length };
}

// Masks a stream line by line. Private keys that span lines stay hidden until their end line.
class LineMasker {
  constructor(masker, write, counts) { this.masker = masker; this.write = write; this.counts = counts; this.decoder = new StringDecoder('utf8'); this.rest = ''; this.inKey = false; }

  add(chunk) {
    this.rest += this.decoder.write(chunk);
    const end = Math.max(this.rest.lastIndexOf('\n'), this.rest.lastIndexOf('\r')) + 1;
    if (end === 0) return;
    this.emit(this.rest.slice(0, end));
    this.rest = this.rest.slice(end);
  }

  end() { this.emit(this.rest + this.decoder.end()); this.rest = ''; }

  emit(text) {
    if (!text) return;
    let body = text;
    if (this.inKey) {
      const m = /-----END [A-Z ]*PRIVATE KEY-----/.exec(body);
      if (!m) return;
      body = body.slice(m.index + m[0].length).replace(/^\r?\n/, '');
      this.inKey = false;
    }
    const begin = body.lastIndexOf('-----BEGIN ');
    if (begin >= 0 && /^-----BEGIN [A-Z ]*PRIVATE KEY-----(?![\s\S]*-----END )/.test(body.slice(begin))) this.inKey = true;
    const masked = this.masker.mask(body);
    countMasked(masked, this.counts);
    this.write(masked);
  }
}

module.exports = { createMasker, LineMasker, notice, withNotice };
```

### src/run.js

**Copy exactly** as the complete file:

```js
'use strict';
const crypto = require('crypto');
const path = require('path');
const { clean, toLines } = require('./text');
const { FILTERS, LIFECYCLE } = require('./filters');
const { launch, Collector } = require('./spawn');
const { loadConfig, which, isFile } = require('./context');
const { createTools } = require('./tools');
const { plan } = require('./plan');
const { createMasker, LineMasker, notice, withNotice } = require('./mask');
const { saveOutput, readOutput, pruneOutputs, recordStats } = require('./store');
const native = require('./native');
const { losesOutput } = require('./terminal');

// The last line tells the agent how to get what is missing.
function hint(id, { hidden = [], full = [] }, noiseRemoved) {
  if (!id) return '[ktk: full output could not be saved]';
  const parts = [];
  if (hidden.length === 1) parts.push(`lines ${hidden[0].join('-')} of ${full.length} hidden; show them: ktk show ${id} ${hidden[0].join('-')}`);
  else if (hidden.length > 1) parts.push(`show hidden lines: ktk show ${id} <from>-<to>`);
  else if (!noiseRemoved) parts.push(`long lines were cut; show them: ktk show ${id} <from>-<to>`);
  if (noiseRemoved) parts.push(`full log: ktk show ${id} raw`);
  return `[ktk: ${parts.join('; ')}]`;
}

const SHORT = 1500; // characters
const MIN_GAIN = 0.8; // shortened output must be below this share of the original
const isHuge = (text) => { const lines = text.split('\n'); return lines.length > 400 || lines.some((l) => l.length > 2000); };

// Builds the text shown to the agent. save(lines, isTree, wantsRaw) stores only what the hint names
// (lines is null when none are hidden) and returns the id or null.
function compose(raw, code, filterName, args, save) {
  const plain = clean(raw).trim();
  if (!plain) return '';
  let res = FILTERS[filterName](raw, args);
  // Filtering must be worth it: short output and small savings are not touched.
  // gitStatus and gitLog are left out, because ktk already changed the command and explains that in a note.
  if (!['gitStatus', 'gitLog'].includes(filterName) && !isHuge(plain)
    && (plain.length <= SHORT || res.text.length > plain.length * MIN_GAIN)) {
    return [plain, res.note].filter(Boolean).join('\n');
  }
  if (!res.text) {
    if (code === 0) return 'ok';
    res = FILTERS.generic(raw, args);
  }
  const squash = (s) => s.replace(/\s+/g, '');
  const noiseRemoved = code !== 0 && squash(res.full.join('')) !== squash(plain) && !res.isTree;
  if (!res.truncated && !noiseRemoved) return res.text;
  return `${res.text}\n${hint(save(res.truncated ? res.full : null, res.isTree, noiseRemoved), res, noiseRemoved)}`;
}

// Without any text, the agent cannot tell a success from a lost result. Exit codes only, no opinion about them.
function outcome(name, args, code, text) {
  if (text) {
    // "mvn -q" prints no BUILD SUCCESS, but the JVM or a plugin can still print something.
    const quiet = name === 'mvn' && args.some((a) => /^(-q|--quiet)$/.test(a)) && args.some((a) => LIFECYCLE.test(a));
    return quiet && code === 0 && !/BUILD SUCCESS/.test(text) ? '[ktk: exit code 0]' : '';
  }
  if (code === 1 && ['grep', 'findstr', 'rg'].includes(name)) return '[ktk: no matches]';
  return code === 0 ? '[ktk: ok, exit code 0, no output]' : `[ktk: exit code ${code}, no output]`;
}

const SLOW = '[ktk: still running. In this terminal Kiro stops reading after one second, so the result can be missing. Do not repeat the command. Tell the user to run "ktk doctor"]';
const GRACE = 1000; // milliseconds without output after the tool has ended

// Resolves to { code, buffer, silent }. Never rejects. In live mode the output is masked and printed line by line.
function execute(spec, ctx, masker) {
  return new Promise((resolve) => {
    const collector = new Collector();
    const counts = new Map();
    const live = spec.live ? [process.stdout, process.stderr].map((s) => new LineMasker(masker, (t) => s.write(t), counts)) : [];
    const child = launch(spec.exe, spec.args, {
      cwd: ctx.cwd,
      // Tools that start cmd.exe must not print the marks of our prompt.
      env: { ...ctx.env, ...(/\]633;/.test(ctx.env.PROMPT || '') ? { PROMPT: '$P$G' } : {}), ...spec.env },
      stdio: [spec.live ? 'inherit' : 'ignore', 'pipe', 'pipe'],
    });
    let done = false;
    let lastData = 0;
    let silent = true;
    let timer = null;
    // Better than an empty result: the agent learns that the command works.
    const slow = !spec.live && losesOutput(ctx.env, process.stdout.isTTY) && setTimeout(() => process.stdout.write(`${SLOW}\n`), 700);
    const end = (code) => {
      if (done) return;
      done = true;
      clearTimeout(slow);
      clearTimeout(timer); // a waiting timer would delay the end of ktk
      for (const l of live) l.end();
      if (notice(counts)) process.stdout.write(`${notice(counts)}\n`);
      resolve({ code, buffer: collector.toBuffer(), silent });
    };
    child.stdout.on('data', (d) => { silent = false; lastData = Date.now(); (live[0] || collector).add(d); });
    child.stderr.on('data', (d) => { silent = false; lastData = Date.now(); (live[1] || collector).add(d); });
    child.on('error', (e) => { process.stderr.write(`ktk: ${masker.mask(e.message)}\n`); end(127); });
    child.on('close', (code) => end(code === null ? 1 : code));
    // A background process such as the Gradle daemon can keep the pipes open after the tool has ended.
    child.on('exit', (code) => {
      const wait = () => {
        if (done) return;
        if (Date.now() - lastData < GRACE) { timer = setTimeout(wait, GRACE / 4); return; }
        child.stdout.destroy();
        child.stderr.destroy();
        end(code === null ? 1 : code);
      };
      if (done) return;
      lastData = Date.now();
      timer = setTimeout(wait, GRACE / 4);
    });
  });
}

// Identifies a repeated command without storing its text.
const runKey = (ctx, name, args) => crypto.createHash('sha256').update(JSON.stringify([ctx.cwd, name, args])).digest('hex').slice(0, 8);

async function run(name, args, ctx) {
  pruneOutputs(ctx); // also when this command saves nothing
  const masker = createMasker(ctx); // throws before anything runs when the rules are invalid
  const cfg = loadConfig(ctx);
  const maskOnly = cfg.mode === 'mask-only';
  const key = runKey(ctx, name, args);
  if (['tree', 'dir', 'cat'].includes(name)) {
    const res = native[name](ctx.cwd, args, masker.mask, maskOnly);
    let text = masker.mask(res.text);
    if (res.truncated) text += `\n${hint(saveOutput(ctx, { lines: res.full.map(masker.mask), isTree: true, raw: null }), res, false)}`;
    text = withNotice(text) || outcome(name, args, res.code, '');
    process.stdout.write(`${text}\n`);
    recordStats(ctx, { t: Date.now(), cmd: name, rawBytes: res.rawBytes, outBytes: Buffer.byteLength(text), key, cut: Boolean(res.truncated), mode: cfg.mode });
    return res.code;
  }
  const spec = plan(name, args, createTools(ctx, cfg), maskOnly);
  if (ctx.env.KTK_DISABLED === '1') spec.live = true;
  const { code, buffer } = await execute(spec, ctx, masker);
  if (spec.live) return code;
  // Masked before filtering and saving, so that no later step sees the original values.
  const output = masker.mask(clean(buffer.toString('utf8')));
  let cut = false;
  const save = (lines, isTree, wantsRaw) => { cut = true; return saveOutput(ctx, { lines, isTree, raw: wantsRaw ? Buffer.from(output) : null }); };
  const shown = withNotice(maskOnly ? output.trimEnd() : compose(output, code, spec.filter, spec.args, save));
  // At the top, because the last line names the saved output.
  const text = [outcome(name, args, code, shown.trim()), shown].filter(Boolean).join('\n');
  process.stdout.write(`${text}\n`);
  recordStats(ctx, { t: Date.now(), cmd: name, rawBytes: buffer.length, outBytes: Buffer.byteLength(text), key, cut, mode: cfg.mode });
  return code;
}

async function raw(args, ctx) {
  if (args.length === 0) throw new Error('usage: ktk raw <command> [args]');
  const file = path.resolve(ctx.cwd, args[0]);
  const exe = /[\\/]/.test(args[0]) && isFile(file) ? file : which(ctx, args[0].replace(/\.(exe|cmd|bat)$/i, ''));
  if (!exe) throw new Error(`${args[0]} not found on PATH; run commands of cmd.exe, such as echo or set, without ktk`);
  recordStats(ctx, { t: Date.now(), cmd: 'raw', rawBytes: 0, outBytes: 0, key: runKey(ctx, args[0], args.slice(1)) });
  const { code, silent } = await execute({ exe, args: args.slice(1), live: true }, ctx, createMasker(ctx));
  // To stderr, so that a file that receives the output stays unchanged.
  if (silent && code !== 127) process.stderr.write(`${outcome(args[0], [], code, '')}\n`);
  return code;
}
// "ktk show <id> [raw] [<from>-<to>]": prints a range of a saved output.
function show(args, ctx) {
  const usage = 'usage: ktk show <id> [raw] [<from>-<to>]';
  const wantsRaw = args[1] === 'raw';
  const rangeText = args[wantsRaw ? 2 : 1];
  if (args.length < 1 || args.length > (wantsRaw ? 3 : 2)) throw new Error(usage);
  const saved = readOutput(ctx, args[0], wantsRaw);
  if (!saved) throw new Error(`no saved output "${args[0]}"; outputs are deleted after 24 hours or 50 newer ones, run the command again`);
  if (saved.text === null) throw new Error(`"${args[0]}" has no raw output; run the command with "ktk raw"`);
  const lines = saved.isRaw ? toLines(saved.text) : saved.text.split('\n');
  const range = rangeText === undefined ? [1, lines.length] : native.parseRange(rangeText, lines.length);
  if (!range) throw new Error(usage);
  let text = native.page(lines, range, (from, to) => `ktk show ${args[0]} ${wantsRaw ? 'raw ' : ''}${from}-${to}`);
  if (saved.isTree) {
    // Repeat the parent folders, so that the range can be read on its own.
    const parents = [];
    let indent = /^ */.exec(lines[range[0] - 1])[0].length;
    for (let i = range[0] - 2; i >= 0 && indent > 0; i--) {
      const own = /^ */.exec(lines[i])[0].length;
      if (own < indent) { parents.unshift(lines[i]); indent = own; }
    }
    text = [...parents, text].join('\n');
  }
  text = withNotice(text);
  process.stdout.write(`${text}\n`);
  // Counted as cost, so that "ktk gain" stays honest.
  recordStats(ctx, { t: Date.now(), cmd: 'show', rawBytes: 0, outBytes: Buffer.byteLength(text) });
  return 0;
}
module.exports = { run, raw, show, compose, outcome, execute };
```

### src/terminal.js

Kiro learns from invisible marks (OSC 633) when a command starts and ends. Command Prompt sends none, so Kiro reads the output one second after it has sent the command, loses everything later, and shows exit code -1. The setting `terminal.integrated.env.windows` with a special `PROMPT` makes Command Prompt report the end of a command. `ktk` reports the start and the exit code.

**Copy exactly** as the complete file:

```js
'use strict';
const fs = require('fs');
const path = require('path');

// Kiro learns from invisible marks (OSC 633) when a command starts and ends. Command Prompt does not send them, so
// Kiro reads the output one second after it has sent the command and loses the rest. This prompt sends the marks
// D (command finished), A (prompt starts) and B (prompt ends). ktk sends C (output starts) and D with the exit code.
const PROMPT = '$e]633;D$e\\$e]633;A$e\\$p$g$e]633;B$e\\';
const KEY = 'terminal.integrated.env.windows';
const LINE = `  ${JSON.stringify(KEY)}: ${JSON.stringify({ PROMPT })}`;
const OUTPUT_STARTS = '\x1b]633;C\x07';
const finished = (code) => `\x1b]633;D;${code}\x07`;

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const settingsFile = (ctx) => (ctx.env.APPDATA ? path.join(ctx.env.APPDATA, 'Kiro', 'User', 'settings.json') : null);
const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, '');

// Finds out how Kiro runs commands: { cmd, marks }. cmd: in Command Prompt. marks: PROMPT is set in the Kiro settings.
function kiroTerminal(ctx, cfg = {}) {
  const user = withoutComments(settingsFile(ctx) ? read(settingsFile(ctx)) : '');
  const project = withoutComments(read(path.join(ctx.cwd, '.vscode', 'settings.json')));
  const profile = (text) => (/"terminal\.integrated\.defaultProfile\.windows"\s*:\s*"([^"]*)"/.exec(text) || [])[1];
  const name = profile(project) || profile(user) || '';
  const cmd = cfg.shell ? cfg.shell === 'cmd' : /command prompt|\bcmd\b/i.test(name);
  return { cmd, marks: cmd && user.includes(KEY) && user.includes(']633;A'), name: cfg.shell || name };
}

// Is this process running in a terminal with our PROMPT, and does its output go there?
const sendsMarks = (env, isTTY) => Boolean(isTTY) && /\]633;A/.test(env.PROMPT || '') && !env.MSYSTEM;
// Is this process running in Command Prompt inside Kiro without our PROMPT? cmd.exe always sets PROMPT.
const losesOutput = (env, isTTY) => Boolean(isTTY) && env.TERM_PROGRAM === 'kiro' && Boolean(env.PROMPT) && !env.MSYSTEM && !sendsMarks(env, isTTY);

// Adds the setting as one line, so that every other byte of the file stays. Returns the new text, or null when the
// key already exists with another value.
function addSetting(text) {
  if (text.includes(LINE)) return text;
  if (withoutComments(text).includes(`"${KEY}"`)) return null;
  if (!text.trim()) return `{\n${LINE}\n}\n`;
  const start = /^\uFEFF?(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*\{/.exec(text);
  if (!start) return null;
  const rest = text.slice(start[0].length);
  const empty = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*\}/.test(rest);
  return `${start[0]}\n${LINE}${empty ? '' : ','}${/^\r?\n/.test(rest) ? '' : '\n'}${rest}`;
}

function removeSetting(text) {
  const at = text.indexOf(LINE);
  if (at < 0) return text;
  let from = at;
  if (text[from - 1] === '\n') from--;
  const end = at + LINE.length + (text[at + LINE.length] === ',' ? 1 : 0);
  return text.slice(0, from) + text.slice(end);
}

function changeSettings(ctx, change, dryRun, log) {
  const file = settingsFile(ctx);
  if (!file) throw new Error('APPDATA is not set; the Kiro settings were not found');
  const text = read(file);
  const next = change(text);
  if (next === null) {
    throw new Error(`${file} already has "${KEY}"; add this value to it yourself: "PROMPT": ${JSON.stringify(PROMPT)}`);
  }
  if (next === text) return false;
  if (dryRun) { log(`would change ${file}`); return true; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  log(`changed ${file}`);
  return true;
}

module.exports = { PROMPT, KEY, OUTPUT_STARTS, finished, settingsFile, kiroTerminal, sendsMarks, losesOutput, addSetting, removeSetting, changeSettings };
```

### src/hook.js

Changes the command of a Kiro tool call. In Command Prompt it also repairs what Kiro and the agent get wrong there: `cwd` becomes `cd /d "<folder>" &&`, a `;` after `cd` becomes `&&`, and the start and end of the command are reported (see `src/terminal.js`).

**Copy exactly** as the complete file:

```js
'use strict';
const path = require('path');
const { rewrite, split } = require('./rewrite');

const SILENT = { code: 0, stdout: '', stderr: '' };
// "cd <folder>;" is PowerShell syntax: cmd.exe takes the whole line as the folder name. "cd" without /d keeps the drive.
const LEADING_CD = /^cd\s+(?:\/d\s+)?("[^"%\r\n]+"|[^\s"&|;%<>^()]+)\s*(?:;|&&)\s*(?=\S)/i;
const isCd = (part) => /^\s*cd\s/i.test(part);

// Kiro runs a command with "cwd" as 'cd "<cwd>" ; <command>', which fails in cmd.exe. The folder is moved into the command.
function moveFolder(command, toolInput, root) {
  const cwd = toolInput.cwd;
  if (typeof cwd !== 'string' || !cwd.trim()) return { command, input: toolInput };
  if (/["%\r\n]/.test(cwd)) return { command, input: toolInput };
  const folder = path.win32.isAbsolute(cwd) || !root ? cwd : path.win32.resolve(root, cwd);
  const { cwd: _, ...input } = toolInput;
  if (/^cd \/d "?[a-z]:[\\/]/i.test(command)) return { command, input };
  return { command: `cd /d "${folder}" && ${command}`, input };
}

// ktk itself reports start and end of a command. Everything else, and several commands in one line, are put between
// "ktk mark" and "ktk done". The text %^errorlevel% becomes the exit code of the command, because "call" reads it again.
const END = ' & call ktk done %^errorlevel%';
function addMarks(command) {
  if (/^ktk mark\b/.test(command) || /[\r\n]/.test(command)) return command;
  const parts = split(command);
  // After "for" and "if", the added text would belong to their body.
  const end = /(^|[&|(])\s*(for|if)\s/i.test(command) || /\^$/.test(command) ? '' : END;
  if (!parts) return `ktk mark & ${command}${end}`;
  const main = parts.filter((p, i) => i % 2 === 0 && p.trim() && !isCd(p));
  if (main.length === 1 && /^\s*ktk\s/.test(main[0]) && !isCd(parts[parts.length - 1])) return command;
  return `ktk mark & ${parts.map((p, i) => (i % 2 === 0 ? p.replace(/^(\s*)ktk (?!--part )/, '$1ktk --part ') : p)).join('')}${end}`;
}

// Pure function: hook payload text in, process result out. log() receives one diagnostic line.
// terminal(folder) returns { cmd, marks }, see terminal.js.
function handleHook(input, { deny, disabled, log, terminal = () => ({}) }) {
  if (disabled) return SILENT;
  let data;
  try { data = JSON.parse(input.replace(/^\uFEFF/, '')); } catch { log('invalid JSON on stdin'); return SILENT; }
  const toolInput = data && typeof data === 'object' ? data.tool_input : null;
  if (!toolInput || typeof toolInput.command !== 'string') {
    // Field names only, never values.
    log(`no tool_input.command; top=${Object.keys(data || {}).join(',')}; tool_input=${Object.keys(toolInput || {}).join(',')}`);
    return SILENT;
  }
  const original = toolInput.command;
  if (deny) {
    const other = rewrite(original);
    return other === null ? SILENT : { code: 2, stdout: '', stderr: `Run this command instead: ${other}\n` };
  }
  const root = typeof data.cwd === 'string' ? data.cwd : '';
  const { cmd, marks } = terminal(root);
  let next = { command: cmd ? original.trim().replace(LEADING_CD, 'cd /d $1 && ') : original, input: toolInput };
  next.command = rewrite(next.command) || next.command;
  if (cmd && next.command.trim()) {
    next = moveFolder(next.command, toolInput, root);
    if (marks && toolInput.run_in_background !== true) next.command = addMarks(next.command);
  }
  if (next.input === toolInput && next.command === (cmd ? original.trim() : original)) return SILENT;
  return {
    code: 0,
    stdout: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...next.input, command: next.command } },
    }),
    stderr: '',
  };
}
module.exports = { handleHook };
```

### src/setup.js

Creates and removes the Kiro files and the terminal setting. The path of every project install is recorded in `projects.json` in the user data folder, so that `ktk uninstall --all` can find it. Deleting only known data files is deliberate, because `KTK_HOME` may point to a folder with other content.

**Copy exactly** as the complete file:

```js
'use strict';
const fs = require('fs');
const path = require('path');
const { kiroTerminal, addSetting, removeSetting, changeSettings } = require('./terminal');
const { loadConfig } = require('./context');

const STEERING = `---
inclusion: always
---
# Kiro Token Killer (ktk)

- The shell is cmd.exe. Use cmd syntax: join commands with \`&&\`, never with \`;\`, and change the folder with \`cd /d\`. Never run powershell, pwsh or .ps1 files: company policy blocks them.
- Start these commands with \`ktk\`: git status, git diff, git log, git show, mvn, gradle, npm test, npm run build, npm run lint, ng build, ng lint, pytest, tsc, eslint.
- To list files by name use \`ktk dir /s /b <folder>\\<pattern>\`. The output is a tree: each folder is printed once, and its content is indented below it. Join the lines to get the path.
- To explore files in the shell use \`ktk tree\`, \`ktk grep -rn <text> <folder>\`, \`ktk find <folder> -name <pattern>\` and \`ktk cat <file>\`.
- Maven: run \`ktk mvn <goals>\`. Never run mvnw or mvnw.cmd.
- Angular tests: run \`ktk ng test --watch=false\`.
- Never add a pipe or a redirect to these commands. ktk already shortens the output.
- Hidden parts are marked with line numbers. Run the \`ktk show <id> <from>-<to>\` command from the last line only when the shown lines are not enough. Never run the original command again for that.
- \`[MASKED:<type>]\` replaces sensitive data such as passwords, phone numbers and addresses. Never write this text into a file, never guess the value, and never try to read it in another way. When you edit a line that contains it, keep the original value and change only the other parts.
- \`ktk mark\` and \`ktk done\` are added automatically. Never type them.
- For unfiltered output run \`ktk raw <command>\`.
`;

function hookConfig(scriptPath, deny) {
  const script = scriptPath.replace(/\\/g, '/');
  return {
    version: 'v1',
    hooks: [{
      name: 'ktk-rewrite',
      description: 'Run supported shell commands through Kiro Token Killer',
      trigger: 'PreToolUse',
      matcher: 'shell',
      action: { type: 'command', command: `node "${script}" hook${deny ? ' --deny' : ''}` },
      timeout: 10,
    }],
  };
}

// Each file ktk owns inside a .kiro folder, with the text that proves ktk wrote it.
const FILES = [
  { rel: path.join('hooks', 'ktk.json'), marker: '"ktk-rewrite"', content: (script, deny) => `${JSON.stringify(hookConfig(script, deny), null, 2)}\n` },
  { rel: path.join('steering', 'ktk.md'), marker: '# Kiro Token Killer (ktk)', content: () => STEERING },
];
const DATA_FILES = ['config.json', 'stats.jsonl', 'hook-debug.log', 'projects.json', 'masking.json'];

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const removeIfEmpty = (dir) => { try { fs.rmdirSync(dir); } catch { /* missing or not empty */ } };
const registryFile = (ctx) => path.join(ctx.dataDir, 'projects.json');

function readProjects(ctx) {
  try {
    const list = JSON.parse(read(registryFile(ctx)));
    return Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
  } catch { return []; }
}

function writeProjects(ctx, projects) {
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  fs.writeFileSync(registryFile(ctx), `${JSON.stringify(projects, null, 2)}\n`);
}

function install(ctx, scriptPath, { global, deny, dryRun, terminal = false }, log) {
  const root = global ? ctx.home : ctx.cwd;
  const plan = FILES.map((f) => ({ file: path.join(root, '.kiro', f.rel), marker: f.marker, content: f.content(scriptPath, deny) }));
  for (const { file, marker } of plan) {
    const current = read(file);
    if (current !== null && !current.includes(marker)) throw new Error(`${file} was not created by ktk; rename or delete it first`);
  }
  for (const { file, content } of plan) {
    if (read(file) === content) { log(`unchanged ${file}`); continue; }
    if (dryRun) { log(`would write ${file}`); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    log(`wrote ${file}`);
  }
  if (!global && !dryRun) {
    const projects = readProjects(ctx);
    if (!projects.includes(root)) writeProjects(ctx, [...projects, root]);
  }
  const { cmd, marks } = kiroTerminal(ctx, loadConfig(ctx));
  if (terminal) {
    if (!cmd) throw new Error('Kiro does not use Command Prompt; first run "Terminal: Select Default Profile" in Kiro and select Command Prompt');
    if (changeSettings(ctx, addSetting, dryRun, log)) log('restart Kiro to use the changed terminal');
    else log('unchanged Kiro terminal setting');
  } else if (cmd && !marks) log('Command Prompt in Kiro loses the output of commands longer than one second; fix it with: ktk install -g kiro --terminal');
}

// Rewrites every existing setup with the current content. Keeps the --deny option of each setup.
function refresh(ctx, scriptPath, log) {
  let found = 0;
  for (const root of new Set([ctx.home, ctx.cwd, ...readProjects(ctx)])) {
    const current = read(path.join(root, '.kiro', FILES[0].rel));
    if (current === null || !current.includes(FILES[0].marker)) continue;
    found++;
    const options = { global: root === ctx.home, deny: / hook --deny"/.test(current), dryRun: false };
    try { install({ ...ctx, cwd: root }, scriptPath, options, log); } catch (e) { log(`skipped ${root}: ${e.message}`); }
  }
  if (found === 0) log('no Kiro setup found; run "ktk install -g kiro"');
}

// Removes the ktk files below root. Returns the number of files found.
function removeFrom(root, dryRun, log) {
  let found = 0;
  let removed = false;
  for (const { rel, marker } of FILES) {
    const file = path.join(root, '.kiro', rel);
    const current = read(file);
    if (current === null) continue;
    found++;
    if (!current.includes(marker)) { log(`kept ${file} (not created by ktk)`); continue; }
    if (dryRun) { log(`would remove ${file}`); continue; }
    fs.rmSync(file);
    removed = true;
    log(`removed ${file}`);
    removeIfEmpty(path.dirname(file));
  }
  if (removed) removeIfEmpty(path.join(root, '.kiro'));
  return found;
}

// A missing or unreadable settings file must not stop the removal of the other files.
function removeTerminal(ctx, dryRun, log) {
  try { return changeSettings(ctx, removeSetting, dryRun, log); } catch { return false; }
}

function uninstall(ctx, { global, dryRun }, log) {
  const root = global ? ctx.home : ctx.cwd;
  const found = removeFrom(root, dryRun, log);
  const changed = global && removeTerminal(ctx, dryRun, log);
  if (found === 0 && !changed) log(`nothing to remove in ${path.join(root, '.kiro')}`);
  if (!global && !dryRun) {
    const projects = readProjects(ctx);
    if (projects.includes(root)) writeProjects(ctx, projects.filter((p) => p !== root));
  }
}

function uninstallAll(ctx, { dryRun }, log) {
  for (const root of new Set([ctx.home, ctx.cwd, ...readProjects(ctx)])) removeFrom(root, dryRun, log);
  removeTerminal(ctx, dryRun, log);
  // Delete known files only: KTK_HOME may point to a folder with other content.
  const logs = path.join(ctx.dataDir, 'logs');
  let names = [];
  try { names = fs.readdirSync(logs).filter((n) => /^\d+-[\w-]+\.(log|raw|txt|tree)$/.test(n)); } catch { /* no logs */ }
  const data = [...DATA_FILES.map((n) => path.join(ctx.dataDir, n)), ...names.map((n) => path.join(logs, n))].filter((f) => fs.existsSync(f));
  if (data.length > 0) log(`${dryRun ? 'would remove' : 'removed'} ${data.length} data files in ${ctx.dataDir}`);
  if (!dryRun) {
    for (const file of data) fs.rmSync(file, { force: true });
    removeIfEmpty(logs);
    removeIfEmpty(ctx.dataDir);
  }
  log('to remove the program itself, run: npm uninstall -g kiro-token-killer');
}

module.exports = { install, uninstall, uninstallAll, refresh, hookConfig, STEERING };
```

### src/update.js

Export: `updateClone`. The tests pass `'git'` as first argument, `cli.js` passes the path found by `which`. **Copy exactly:**

```js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REINSTALL = 'download the new version, run "npm install -g ." in its folder, then "ktk update --refresh"';

// Runs one git command in root and returns its trimmed output. Throws with the git message on failure.
function runGit(git, root, args) {
  const res = spawnSync(git, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (res.error) throw new Error(`git ${args[0]} failed: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args[0]} failed: ${res.stderr.trim() || `exit code ${res.status}`}`);
  return res.stdout.trim();
}

// Updates the git clone in root with a fast-forward. Returns true when files changed.
function updateClone(git, root, { check }, log) {
  if (!fs.existsSync(path.join(root, '.git'))) throw new Error(`${root} is not a git clone; ${REINSTALL}`);
  const run = (...args) => runGit(git, root, args);
  const versionAt = (rev) => JSON.parse(run('show', `${rev}:package.json`));
  run('fetch', '--quiet');
  const target = run('rev-parse', '@{upstream}');
  const behind = Number(run('rev-list', '--count', `HEAD..${target}`));
  const current = versionAt('HEAD');
  if (behind === 0) { log(`ktk ${current.version} is up to date`); return false; }
  const next = versionAt(target);
  log(`${check ? 'update available' : 'updating'}: ${current.version} -> ${next.version}, ${behind} new commits`);
  log(run('log', '--format=  %h %s', '--max-count=20', `HEAD..${target}`));
  if (check) return false;
  const needed = Number(/\d+/.exec(next.engines.node)[0]);
  if (Number(process.versions.node.split('.')[0]) < needed) throw new Error(`the new version needs Node.js ${needed} or later; nothing was changed`);
  if (run('status', '--porcelain', '--untracked-files=no')) throw new Error(`${root} has local changes; nothing was changed`);
  if (run('rev-list', '--count', `${target}..HEAD`) !== '0') throw new Error(`${root} has local commits; nothing was changed`);
  run('merge', '--ff-only', '--quiet', target);
  log(`updated to ${next.version}`);
  return true;
}
```

### src/report.js

Exports: `doctorLines(ctx)`, `gainLines(ctx)`, `countRecovery(stats)` and `recoveryLines(ctx)`. All except `countRecovery` return `string[]`.

`doctorLines`: one line per row, format `label.padEnd(15) + ' ' + (value || 'NOT FOUND')`:

| Label | Value |
|---|---|
| `node` | `process.version` |
| `git` | `which(ctx, 'git')` |
| `git unix tools` | `gitRoot(ctx)` |
| `maven` | `<exe> (<source>)`, or `ERROR <message>` when `findMaven` throws |
| `gradle` | `gradlew.bat` when that file is in `ctx.cwd`, otherwise `which(ctx, 'gradle')` |
| `npm` | `which(ctx, 'npm')` |
| `python` | `which(ctx, 'python')`, otherwise `which(ctx, 'py')` |
| `ruff` | `which(ctx, 'ruff')` |
| `rg` | `which(ctx, 'rg')` |
| `JAVA_HOME` | `ctx.env.JAVA_HOME` |
| `jdks` | `<version>=<folder>` for each JDK, joined with `; ` |
| `project java` | `cfg.java`, otherwise `requiredJava(ctx.cwd)` |
| `hook (project)` | full path of `.kiro\hooks\ktk.json` in `ctx.cwd` when that file exists |
| `hook (global)` | full path of `.kiro\hooks\ktk.json` in `ctx.home` when that file exists |
| `kiro terminal` | `terminalState(ctx, cfg)`, see below |
| `mode` | `cfg.mode` |
| `masking` | `on, <ruleCount> company rules` with `createMasker(ctx).ruleCount`, or `ERROR <message>` when `createMasker` throws |
| `ktk on PATH` | `which(ctx, 'ktk')` |

`gainLines`: with no statistics return `['no data yet']`. Otherwise a header row, one row per `cmd` sorted ascending, and a last row `TOTAL`. Columns: `command` (`padEnd(10)`), `runs` (`padStart(6)`), `raw tokens` (`padStart(12)`), `ktk tokens` (`padStart(12)`), `saved` (`padStart(8)`), joined without a separator. Tokens = `Math.round(bytes / 4)`. Saved = `Math.round((1 - out / raw) * 100) + '%'`, or `0%` when raw is 0.

`terminalState`, **copy exactly:**

```js
// Only a process inside the terminal can see whether Kiro applied the setting.
function terminalState(ctx, cfg, isTTY = process.stdout.isTTY) {
  const { cmd, marks, name } = kiroTerminal(ctx, cfg);
  if (!cmd) return `${name || 'default'} (not Command Prompt)`;
  if (!marks) return 'Command Prompt, LOSES OUTPUT after one second; run "ktk install -g kiro --terminal"';
  if (losesOutput(ctx.env, isTTY)) return 'Command Prompt, setting not active yet; restart Kiro';
  return `Command Prompt, reports the end of commands${sendsMarks(ctx.env, isTTY) ? ' (active here)' : ''}`;
}
```

`countRecovery` and `recoveryLines`, **copy exactly:**

```js
// How often the agent had to fetch output again after ktk shortened it. This costs an extra model turn.
function countRecovery(stats) {
  const count = { runs: 0, cut: 0, show: 0, raw: 0, rerun: 0 };
  const last = new Map(); // key -> time of the last shortened run
  for (const r of stats) {
    if (r.cmd === 'show') { count.show++; continue; }
    if (r.cmd === 'raw') { if (last.size > 0) count.raw++; continue; }
    count.runs++;
    const before = last.get(r.key);
    if (before !== undefined && r.t - before <= 120000) count.rerun++;
    if (r.cut) { count.cut++; last.set(r.key, r.t); } else last.delete(r.key);
  }
  return { ...count, total: count.show + count.raw + count.rerun };
}

function recoveryLines(ctx) {
  const c = countRecovery(readStats(ctx));
  if (c.runs === 0) return ['no data yet'];
  return [
    `tool commands          ${c.runs}`,
    `shortened outputs      ${c.cut}`,
    `fetched again          ${c.total} (ktk show ${c.show}, ktk raw ${c.raw}, same command within 2 minutes ${c.rerun})`,
    `recovery rate          ${Math.round((c.total / c.runs) * 1000) / 10}% of all tool commands`,
  ];
}
```

### src/cli.js

Dispatches the commands. A command without a filter runs unfiltered through `raw`, because an error message would only cost the agent another turn.

**Copy exactly** as the complete file:

```js
'use strict';
const path = require('path');
const { createContext } = require('./context');

const HELP = `ktk - Kiro Token Killer

  ktk <tool> [args]          run a tool and shorten its output
  ktk raw <command> [args]   run a command without filtering
  ktk show <id> [<from>-<to>]  show hidden lines of an earlier output, or "ktk show <id> raw"
  ktk rewrite "<command>"    show what the Kiro hook would run
  ktk install kiro           set up Kiro for this project
  ktk install -g kiro        set up Kiro for all projects of this user
  ktk uninstall kiro         remove the setup from this project
  ktk uninstall -g kiro      remove the setup for all projects of this user
  ktk uninstall --all        remove every setup and all ktk data
  ktk update                 get the newest version and refresh every setup
  ktk doctor                 show detected tools
  ktk gain                   show estimated savings, or with --recovery how often output was fetched again
  ktk hook [--deny]          used by Kiro, reads JSON from stdin

install options: --deny (block instead of rewrite), --dry-run (write nothing),
  --terminal (with -g: let Command Prompt in Kiro report when a command has ended)
uninstall options: --dry-run (remove nothing)
update options: --check (only show what is new), --refresh (only refresh every setup)

tools: git mvn gradle npm ng jest vitest tsc eslint prettier pytest mypy ruff pip ls tree dir cat find grep findstr rg
`;

// Error messages and debug logs can contain command arguments. Without valid rules nothing of them is shown.
function safe(ctx, text) {
  try { return require('./mask').createMasker(ctx).mask(text); } catch { return '(hidden, because masking.json is invalid; run "ktk doctor")'; }
}

const readStdin = () => new Promise((resolve) => {
  const chunks = [];
  process.stdin.on('data', (d) => chunks.push(d));
  process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  process.stdin.on('error', () => resolve(''));
});

function flags(args, allowed) {
  const bad = args.find((a) => !allowed.includes(a));
  if (bad !== undefined) throw new Error(`unknown option "${bad}"`);
  return (name) => args.includes(name);
}

const SETUP_USAGE = {
  install: 'usage: ktk install [-g] kiro [--deny] [--dry-run], or ktk install -g kiro --terminal [--dry-run]',
  uninstall: 'usage: ktk uninstall [-g] kiro [--dry-run], or ktk uninstall --all [--dry-run]',
};

function setup(action, args, ctx) {
  const { install, uninstall, uninstallAll } = require('./setup');
  const has = flags(args.filter((a) => a !== 'kiro'), ['-g', '--global', '--dry-run', ...(action === 'install' ? ['--deny', '--terminal'] : ['--all'])]);
  const targets = args.filter((a) => a === 'kiro').length;
  const options = { global: has('-g') || has('--global'), deny: has('--deny'), dryRun: has('--dry-run'), terminal: has('--terminal') };
  const log = (line) => process.stdout.write(`${line}\n`);
  if (has('--all')) {
    if (targets > 0 || options.global) throw new Error(SETUP_USAGE.uninstall);
    uninstallAll(ctx, options, log);
    return 0;
  }
  if (targets !== 1 || (options.terminal && !options.global)) throw new Error(SETUP_USAGE[action]);
  if (action === 'install') install(ctx, path.resolve(__dirname, '..', 'bin', 'ktk.js'), options, log);
  else uninstall(ctx, options, log);
  return 0;
}

function update(args, ctx) {
  const has = flags(args, ['--check', '--refresh']);
  if (args.length > 1) throw new Error('usage: ktk update [--check | --refresh]');
  const root = path.resolve(__dirname, '..');
  const script = path.join(root, 'bin', 'ktk.js');
  const log = (line) => process.stdout.write(`${line}\n`);
  if (has('--refresh')) { require('./setup').refresh(ctx, script, log); return 0; }
  const git = require('./context').which(ctx, 'git');
  if (!git) throw new Error('git not found; run "ktk doctor"');
  if (!require('./update').updateClone(git, root, { check: has('--check') }, log)) return 0;
  // A new process, so that the new code writes the setup files.
  const res = require('child_process').spawnSync(process.execPath, [script, 'update', '--refresh'], { cwd: ctx.cwd, env: ctx.env, stdio: 'inherit', windowsHide: true });
  return res.status === null ? 1 : res.status;
}

async function hook(args, ctx) {
  try {
    const { handleHook } = require('./hook');
    const { debugLog } = require('./store');
    const input = await readStdin();
    if (ctx.env.KTK_DEBUG === '1') debugLog(ctx, safe(ctx, input));
    const { kiroTerminal } = require('./terminal');
    const { loadConfig } = require('./context');
    const terminal = (cwd) => kiroTerminal({ ...ctx, cwd: cwd || ctx.cwd }, loadConfig(ctx));
    const res = handleHook(input, {
      terminal, deny: args.includes('--deny'), disabled: ctx.env.KTK_DISABLED === '1', log: (t) => debugLog(ctx, t) });
    process.stdout.write(res.stdout);
    process.stderr.write(res.stderr);
    return res.code;
  } catch { return 0; } // a bug in ktk must never block Kiro
}

// Runs one command and reports its start and end to Kiro, see terminal.js.
// "--part": the command is one of several in a line, so the line as a whole is reported by "ktk mark"
// and "ktk done <exit code>".
async function main(argv, ctx = createContext()) {
  const { sendsMarks, OUTPUT_STARTS, finished } = require('./terminal');
  const part = argv[0] === '--part';
  const marks = !part && argv[0] !== 'hook' && sendsMarks(ctx.env, process.stdout.isTTY);
  if (marks && argv[0] !== 'done') process.stdout.write(OUTPUT_STARTS);
  if (argv[0] === 'mark') return 0;
  const code = argv[0] === 'done' ? Number(argv[1]) || 0 : await dispatch(part ? argv.slice(1) : argv, ctx);
  if (marks) process.stdout.write(finished(code));
  return code;
}

// "ktk npx jest" is "ktk jest". Commands without a filter run unfiltered, because an error would only cost a turn.
function runTool(argv, ctx) {
  const { toolName } = require('./rewrite');
  const { run, raw } = require('./run');
  const { name, used, known } = toolName(argv);
  return known ? run(name, argv.slice(used), ctx) : raw(argv, ctx);
}

async function dispatch(argv, ctx) {
  const [cmd, ...args] = argv;
  const print = (lines) => { process.stdout.write(`${lines.join('\n')}\n`); return 0; };
  if (cmd === 'hook') return hook(args, ctx);
  try {
    switch (cmd) {
      case undefined: case 'help': case '--help': case '-h': process.stdout.write(HELP); return 0;
      case '--version': return print([require('../package.json').version]);
      case 'rewrite': return print([require('./rewrite').rewrite(args.join(' ')) || '(unchanged)']);
      case 'doctor': return print(require('./report').doctorLines(ctx));
      case 'gain': return print(flags(args, ['--recovery'])('--recovery') ? require('./report').recoveryLines(ctx) : require('./report').gainLines(ctx));
      case 'init': return setup('install', ['kiro', ...args], ctx);
      case 'install': case 'uninstall': return setup(cmd, args, ctx);
      case 'update': return update(args, ctx);
      case 'show': return require('./run').show(args, ctx);
      case 'raw': return await require('./run').raw(args, ctx);
      default: return await runTool(argv, ctx);
    }
  } catch (e) {
    process.stderr.write(`ktk: ${/masking\.json/.test(e.message) ? e.message : safe(ctx, e.message)}\n`);
    return 1;
  }
}
module.exports = { main, HELP };
```

## Data Models

### config.json in the user data folder

All keys are optional.

```json
{
  "mode": "filter",
  "java": 17,
  "maven": {
    "home": "C:/Program Files/JetBrains/IntelliJ IDEA/plugins/maven/lib/maven3",
    "settings": "C:/Users/me/.m2/settings.xml"
  },
  "jdks": { "8": "C:/Java/jdk8", "17": "C:/Java/jdk-17" }
}
```

### .ktk.json in a project

```json
{ "java": 8, "mode": "mask-only" }
```

### masking.json in the user data folder

Company rules for masking. Both keys are optional. The rules are added to the built-in ones and cannot remove them.

```json
{
  "keys": { "account": ["custody code"] },
  "patterns": [{ "type": "employee", "regex": "EMP\\d{5}", "ignoreCase": true }]
}
```

`keys`: a type and names of fields, in lower case with spaces. `custody code` matches `custodyCode`, `CUSTODY_CODE` and `custody-code`. `patterns`: a type and a JavaScript regular expression.

### projects.json in the user data folder

An array of absolute project folders: `["C:\\work\\api"]`

### stats.jsonl

One JSON object per line: `{"t":1798270000000,"cmd":"mvn","rawBytes":52000,"outBytes":900,"key":"1f0c9a3e","cut":true,"mode":"filter"}`. `key` is a short hash of folder and command, `cut` tells that the output named a `ktk show` command.

### test/vectors.json

| Section | Item | Check |
|---|---|---|
| `rewrite` | `{ in, out }` | `rewrite(in)` strictly equals `out` (`null` = no rewrite) |
| `cmdLine` | `{ exe, args, out }` or `{ exe, args, throws: true }` | `cmdLine(exe, args)` equals `out`, or throws |
| `majorVersion` | `{ in, out }` | `majorVersion(in)` equals `out` |
| `javaVersion` | `{ pom, gradle, out }` | `versionIn(pom, gradle)` equals `out` |
| `filters` | `{ name, filter, args, raw, text, truncated }` | `FILTERS[filter](raw.join('\n'), args)` returns this `text` (joined with `\n`) and `truncated`. Ignore the other fields |
| `plan` | `{ name, args, scripts?, out }` | `plan(name, args, stubTools)` has the values in `out`. Missing `live` counts as `false`, missing `env` as `{}` |
| `mask` | `{ in, out }` | `mask(in)` equals `out`, with a masker whose environment is `{ DB_PASSWORD: 'Zx9!demoPass' }` |
| `terminal` | `{ name, terminal, in, command, input }` | `handleHook(in, …)` with `terminal: () => terminal` returns `input` as `updatedInput`, or no output when `input` is `null`. Running the hook again on its result changes nothing |
| `hook` | `{ name, in, deny, out, logs }` | `handleHook(in, { deny, disabled: false, log })` deep-equals `out`, and `log` was called `logs` times |

`stubTools` for the `plan` section, **copy exactly** into the test:

```js
const T = 'C:\\t\\';
const stubTools = (scripts = {}) => ({
  path: (n) => `${T}${n}.${n === 'npm' ? 'cmd' : 'exe'}`,
  unix: (n) => `${T}${n}.exe`,
  maven: () => `${T}mvn.cmd`,
  mavenSettings: 'C:\\s.xml',
  buildEnv: () => ({}),
  npmScript: (n) => scripts[n] || '',
  nodeBin: (n) => `${T}${n}.cmd`,
  python: () => `${T}python.exe`,
  gradle: () => `${T}gradlew.bat`,
});
```

## Correctness Properties

*A property is a statement that must hold for every valid input. Each property is tested with generated inputs.*

### Property 1: Rewriting is stable

*For any* command line, if the Rewriter returns a rewrite, then rewriting that result returns no rewrite.

**Validates: Requirements 1.1, 2.5**

### Property 2: Unsafe syntax is never rewritten

*For any* command line, if the Rewriter returns a rewrite, then the result contains, outside double quotes, no `<`, no `^`, no single `|` and no `>`, except in `2>&1`, `2>nul`, `| head`, `| tail` and `| more`.

**Validates: Requirements 2.1**

### Property 3: Output stays within limits

*For any* list of lines, `finish(lines, 20, 10)` returns at most 21 lines, and each line has at most 30 characters.

**Validates: Requirements 5.4**

### Property 4: A failure is never silent

*For any* Filter and any raw output that contains a visible character, `compose` with exit code 1 returns non-empty text.

**Validates: Requirements 5.3**

### Property 5: The hook never blocks by accident

*For any* input text, `handleHook` with `deny: false` does not throw and returns code 0.

**Validates: Requirements 3.3, 3.5, 3.6**

### Property 6: Masking is stable

*For any* item of the Vectors section `mask`, masking the result again changes nothing.

**Validates: Requirements 14.1**

## Error Handling

| Situation | Result |
|---|---|
| Executable or Maven missing | stderr `ktk: <name> not found; run "ktk doctor"`, exit code 1 |
| Unsupported tool name | stderr message with the `ktk raw` hint, exit code 1 |
| Forbidden character in an argument for a batch file | stderr message, exit code 1, tool not started |
| Tool cannot be started | stderr message, exit code 127 |
| Tool ended by a signal | exit code 1 |
| Tool ended, but a background process keeps its output open | wait until one second passes without output, then continue |
| Output cannot be saved | last line `[ktk: full output could not be saved]`, exit code of the tool |
| Statistics cannot be written | ignored |
| `masking.json` is invalid or unreadable | stderr message, exit code 1, tool not started |
| Any error in `ktk hook` | no output, exit code 0 |

## Testing Strategy

- One test file per module: `test/<module>.test.js`. In addition: `test/properties.test.js` for the Correctness Properties and `test/evidence.test.js` for what must survive filtering. The repository also contains `test/bench.test.js`, which belongs to the folder `bench`. Put no other `.js` files in `test`.
- Load Vectors with `require('./vectors.json')` and create one `test(...)` per item, so that a failure names the item.
- Do not open or print `vectors.json` as a whole. When an item fails, read only that item.
- Never change `test/vectors.json` and never change an expected value to make a test pass.
- Property tests use no library. Use this generator, so that every run is identical:

```js
let seed = 1;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (list) => list[Math.floor(random() * list.length)];
```

- File system tests use a new folder from `fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'))` and a context from `createContext({ env, home, cwd })`. They never read the real home folder.
- Tests need no network, no Maven, no JDK and no Python.
