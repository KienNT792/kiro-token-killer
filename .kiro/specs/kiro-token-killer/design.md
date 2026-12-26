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
  run --> filters[filters.js] --> text[text.js]
  run --> store[store.js]
```

### Files

| File | Content | May require (project files) |
|---|---|---|
| `package.json` | package definition | |
| `bin/ktk.js` | process entry | `src/cli.js` |
| `src/text.js` | text helpers | |
| `src/filters.js` | all Filters | `text` |
| `src/rewrite.js` | Rewriter | |
| `src/spawn.js` | process start, output collector | |
| `src/context.js` | context object, configuration, executable search | |
| `src/store.js` | logs and statistics | |
| `src/java.js` | Maven and JDK selection | `context` |
| `src/hook.js` | hook logic | `rewrite` |
| `src/plan.js` | tool name and arguments to a run plan | `rewrite` |
| `src/tools.js` | real executable lookup used by the plan | `context`, `java` |
| `src/native.js` | `tree` and `cat` | `text`, `filters` |
| `src/setup.js` | `ktk install`, `ktk uninstall` | |
| `src/update.js` | `ktk update` | |
| `src/report.js` | `ktk doctor`, `ktk gain` | `context`, `java`, `store` |
| `src/run.js` | Runner | all of the above except `hook`, `setup`, `update`, `report` |
| `src/cli.js` | command dispatch | all |

Create no other source files. Load project modules with relative paths, for example `require('./text')`.

## Components and Interfaces

### package.json

**Copy exactly:**

```json
{
  "name": "kiro-token-killer",
  "version": "0.3.0",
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

Exports: `clean`, `toLines`, `finish`. **Copy exactly:**

```js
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
```

### src/filters.js

Exports: `FILTERS`, `NOISE_DIRS`. Imports `toLines` and `finish` from `./text`.

Every Filter has the signature `(raw: string, args: string[]) => { text: string, truncated: boolean }`. Filters are pure functions.

**Copy exactly:**

```js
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
```

Write these functions from the steps below:

| Function | Steps |
|---|---|
| `dropFilter({ max, patterns })` | Returns a Filter: take `toLines(raw)`, remove each line that matches any pattern, return `finish(lines, max)` |
| `jsTest(raw)` | 1. Take `toLines(raw)`. 2. For each line that matches `/Executed (\d+) of (\d+)/`: remove it when the two numbers differ and the line does not contain `FAILED`. 3. Join with `\n` and return `dropFilter(DROP.jsTest)(joined)` |
| `gitStatus(raw)` | 1. Take `toLines(raw)` without empty lines. 2. If exactly one line is left and it starts with `## `, return `{ text: line + '\nclean', truncated: false }`. 3. Otherwise return `finish(lines, 60)` |
| `gitLog(raw, args)` | 1. `res = finish(toLines(raw), 200)`. 2. If `args` includes `--max-count=20` and `res.text` has 20 or more lines, append `\n[ktk: limited to 20 commits; add -n <count> for more]` to `res.text`. 3. Return `res` |
| `isNoise(p)` | True when any part of `p.split(/[\\/]/)` is in `NOISE_DIRS` |
| `find(raw, args)` | 1. Take `toLines(raw)` without empty lines. 2. If any argument is noise, return `finish(lines, 150)`. 3. Keep lines that are not noise and call `finish(kept, 150)`. 4. If lines were removed, add a last line `[ktk: <count> paths hidden in build or dependency folders]`. If no path was kept, this line is the whole text. 5. `truncated` comes from `finish` only |

`FILTERS` is an object with exactly these keys: `generic`, `npm`, `ngBuild`, `lint`, `pytest`, `pip`, `ls` (each `dropFilter(DROP.<key>)`), and `jsTest`, `maven`, `gradle`, `gitStatus`, `gitLog`, `gitDiff`, `search`, `find`.

### src/rewrite.js

Exports: `rewrite`, `gitSubIndex`, `isWatch`. **Copy exactly:**

```js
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
    if (c === '2' && /\s$/.test(cur) && command.startsWith('2>&1', i) && /^\s*(&|\|\||$)/.test(command.slice(i + 4))) {
      cur += '2>&1';
      i += 3;
      continue;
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
const some = (args, re) => args.some((a) => re.test(a));
const isWatch = (args) => some(args, /^(--watch|--watch=true|--watchAll|-w)$/);
const slash = (args) => some(args, /^\//); // cmd.exe style switch such as /f

// Skips the global options --no-pager and -C <path>. Returns the index of the git subcommand.
function gitSubIndex(args) {
  let i = 0;
  while (args[i] === '--no-pager' || args[i] === '-C') i += args[i] === '-C' ? 2 : 1;
  return i;
}

const ELIGIBLE = {
  git: (a) => {
    const at = gitSubIndex(a);
    const rest = a.slice(at + 1);
    if (some(rest, /^--output/)) return false;
    if (a[at] === 'branch') return rest.every((x) => /^(-a|-r|-v|-vv|--all|--list)$/.test(x));
    return ['status', 'diff', 'log', 'show', 'fetch'].includes(a[at]);
  },
  mvn: (a) => {
    const goals = a.filter((x) => !x.startsWith('-'));
    return some(goals, /^(compile|test-compile|test|integration-test|package|verify|install|dependency:tree|dependency:list)$/)
      && !some(goals, /^deploy$|:deploy$|^release:|^spring-boot:run$|^quarkus:dev$|^exec:/);
  },
  gradle: (a) => some(a, /^(.*:)?(build|test|check|classes|testClasses|dependencies|assemble\w*|compile\w*|lint\w*)$/)
    && !some(a, /^(.*:)?(publish\w*|bootRun|run)$|^--continuous$|^-t$/),
  npm: (a) => !isWatch(a) && (['test', 'ci', 'install', 'ls'].includes(a[0])
    || (a[0] === 'run' && /^(build|test|lint)/.test(a[1] || '') && !/watch|serve|dev/.test(a[1]))),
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
  cat: (a) => a.length === 1 && /^[^-/]/.test(a[0]) && !/[*?]/.test(a[0]),
  find: (a) => !slash(a) && some(a, /^-(name|iname|type|path|maxdepth|mtime|size)$/)
    && !some(a, /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/),
  grep: (a) => some(a, /^-[a-zA-Z]*[rR]/),
  rg: () => true,
};

function rewriteSegment(segment) {
  const text = segment.replace(/\s+2>&1(\s*)$/, '$1');
  const tokens = [...text.matchAll(/(?:"[^"]*"|[^\s"])+/g)]
    .map((m) => ({ value: m[0].replace(/"/g, ''), start: m.index, end: m.index + m[0].length }));
  if (tokens.length === 0) return null;
  const words = tokens.map((t) => t.value);
  let used = 1; // number of leading tokens replaced by the tool name
  let name = words[0].toLowerCase().replace(/\.(cmd|bat|exe)$/, '');
  if (/^\.[\\/](mvnw|gradlew)$/.test(name)) name = name.slice(2);
  if (name === 'npx' && NPX_TOOLS.includes(words[1])) { name = words[1]; used = 2; }
  else if (['python', 'python3', 'py'].includes(name) && words[1] === '-m' && PY_MODULES.includes(words[2])) { name = words[2]; used = 3; }
  name = { mvnw: 'mvn', gradlew: 'gradle', pip3: 'pip', type: 'cat' }[name] || name;
  if (!Object.prototype.hasOwnProperty.call(ELIGIBLE, name)) return null;
  if (BATCH_TOOLS.includes(name) && text.includes('%')) return null;
  if (!ELIGIBLE[name](words.slice(used))) return null;
  return `${text.slice(0, tokens[0].start)}ktk ${name}${text.slice(tokens[used - 1].end)}`;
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
| `loadConfig(ctx)` | `user` = `readJson(dataDir/config.json)`, `project` = `readJson(cwd/.ktk.json)`. Return exactly `{ java, maven, jdks }` with `java`: `project.java` if set, otherwise `user.java`, converted with `Number`; `null` when missing or not a number. `maven`: `user.maven`, or `{}` when missing. `jdks`: `user.jdks`, or `{}` when missing |
| `which(ctx, name, dirs)` | For each folder in `dirs`, then for each extension in the order `.exe`, `.cmd`, `.bat`: return `path.join(dir, name + ext)` if it is a file. Otherwise `null`. Default for `dirs`: the PATH folders described below |
| `gitRoot(ctx)` | First existing candidate that contains the folder `usr\bin`: 1. two levels above `git.exe` found by `which` (`path.resolve(git, '..', '..')`), 2. three levels above it, 3. `<ProgramFiles>\Git`, 4. `<LOCALAPPDATA>\Programs\Git`. Otherwise `null` |
| `unixTool(ctx, name)` | `which(ctx, name, [<gitRoot>\usr\bin])`, or `null` when there is no Git root. Never search PATH, because `C:\Windows\System32\find.exe` is a different program |

PATH folders: split `ctx.env.PATH`, or `ctx.env.Path` when `PATH` is not set, at `path.delimiter`. Remove `"` and surrounding spaces. Remove empty entries, entries that are not absolute, and entries that match `/[\\/]Microsoft[\\/]WindowsApps[\\/]?$/i`.

### src/store.js

Exports: `debugLog`, `recordStats`, `saveLog`, `readStats`. No function in this file throws.

| Function | Behavior |
|---|---|
| `append(file, line, maxBytes)` (internal) | Create the folder. If the file is larger than `maxBytes`, delete it. Append `line + '\n'`. Ignore all errors |
| `debugLog(ctx, text)` | `append` to `dataDir/hook-debug.log`, limit 1 MiB |
| `recordStats(ctx, entry)` | `append` `JSON.stringify(entry)` to `dataDir/stats.jsonl`, limit 5 MiB |
| `saveLog(ctx, name, buffer)` | Write `buffer` to `dataDir/logs/<Date.now()>-<process.pid>-<name>.log`. Then sort all `*.log` names in that folder ascending and delete all but the last 20. Return the path with `/` instead of `\`. Return `null` on any error |
| `readStats(ctx)` | Array of parsed lines of `stats.jsonl`. Skip invalid lines. Return `[]` when the file is missing |

### src/java.js

Exports: `majorVersion`, `versionIn`, `requiredJava`, `jdkVersion`, `findJdks`, `javaEnv`, `findMaven`.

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

IntelliJ folders, in this order: folders from `subdirs(<ProgramFiles>\JetBrains)`, then from `subdirs(<LOCALAPPDATA>\Programs)`, both only when the folder name matches `/idea/i`. Then for each folder in `subdirs(<LOCALAPPDATA>\JetBrains\Toolbox\apps)` whose name matches `/idea/i`: all folders two levels below it. Skip a root when its environment variable is not set.

### src/tools.js

Export: `createTools(ctx, cfg)`. It returns the object below. When an executable is missing, throw `Error('<name> not found; run "ktk doctor"')`.

| Member | Behavior |
|---|---|
| `path(name)` | `which(ctx, name)` |
| `unix(name)` | `unixTool(ctx, name)`. Name in the error: `<name> (Git for Windows)` |
| `maven()` | `findMaven(ctx, cfg).exe`. Name in the error: `Maven` |
| `mavenSettings` | `cfg.maven.settings`, or `null` when missing (a value, not a function) |
| `javaEnv(tool)` | `javaEnv(ctx, cfg, tool)` from `java.js` |
| `npmScript(name)` | The text of `scripts[name]` in `<cwd>\package.json`, or `''` |
| `nodeBin(name)` | From `ctx.cwd` up to the drive root: `which(ctx, name, [<dir>\node_modules\.bin])`. First hit wins. Otherwise `which(ctx, name)` |
| `python()` | `python` in the `Scripts` folder of the first match of `VIRTUAL_ENV`, `<cwd>\.venv`, `<cwd>\venv`. Otherwise `which` for `python`, then for `py` |
| `gradle()` | `<cwd>\gradlew.bat` when it is a file, otherwise `which(ctx, 'gradle')`. Name in the error: `gradle` |

### src/plan.js

Export: `plan(name, args, tools)`. Imports `gitSubIndex` and `isWatch` from `./rewrite`. It starts no process and reads no file except through `tools`.

**Copy exactly:**

```js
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
```

Returns `{ exe, args, filter, env?, live? }`. `filter` is a key of `FILTERS`. Missing `env` means `{}`. Missing `live` means `false`.

| name | exe | args | filter | live is true when |
|---|---|---|---|---|
| `git` | `tools.path('git')` | see Git table | see Git table | never |
| `mvn` | `tools.maven()` | `-B`, `-Dstyle.color=never`, then `-s <mavenSettings>` when set, then args | `maven` | an argument matches `MVN_LIVE` |
| `gradle` | `tools.gradle()` | `--console=plain`, then args | `gradle` | an argument matches `GRADLE_LIVE` |
| `npm` | `tools.path('npm')` | args | see npm rules | see npm rules |
| `ng` | `tools.nodeBin('ng')` | args | `test`: `jsTest`, `lint`: `lint`, otherwise `ngBuild` | `args[0]` is `serve`, or `isWatch(args)`, or `args[0]` is `test` and no argument matches `NO_WATCH` |
| `jest` | `tools.nodeBin('jest')` | args | `jsTest` | `isWatch(args)` |
| `vitest` | `tools.nodeBin('vitest')` | args | `jsTest` | `isWatch(args)`, or neither `args[0]` is `run` nor args include `--run` |
| `tsc` | `tools.nodeBin('tsc')` | args | `lint` | `isWatch(args)` |
| `eslint`, `prettier` | `tools.nodeBin(name)` | args | `lint` | never |
| `pytest` | `tools.python()` | `-m`, `pytest`, then args | `pytest` | never |
| `mypy` | `tools.python()` | `-m`, `mypy`, then args | `lint` | never |
| `pip` | `tools.python()` | `-m`, `pip`, then args | `pip` | never |
| `ruff` | `tools.path('ruff')` | args | `lint` | `isWatch(args)` |
| `ls` | `tools.unix('ls')` | args | `ls` | never |
| `find` | `tools.unix('find')` | args | `find` | never |
| `grep` | `tools.unix('grep')` | args | `search` | never |
| `rg` | `tools.path('rg')` | `--line-number`, `--no-heading`, `--color=never`, then args | `search` | never |
| any other name | throw `Error('unsupported command "<name>"; use "ktk raw <name> ..."')` | | | |

`env`: `mvn` uses `tools.javaEnv('maven')`, `gradle` uses `tools.javaEnv('gradle')`, `find` and `grep` use `{ MSYS: 'noglob' }` so that Git for Windows does not expand patterns such as `*.java`.

**Git table.** `at = gitSubIndex(args)`, `sub = args[at]`, `head = args.slice(0, at + 1)`, `rest = args.slice(at + 1)`.

| sub | args | filter |
|---|---|---|
| `status` and `rest` is empty | head, `--porcelain=v1`, `--branch` | `gitStatus` |
| `log` | head, extra, rest. `extra` starts empty. Add `--pretty=format:%h %ad %an: %s` and `--date=short` when no item of `rest` matches `LOG_HAS_FORMAT`. Then add `--max-count=20` when no item of `rest` matches `LOG_HAS_LIMIT` | `gitDiff` when `rest` contains `-p` or `--patch`, otherwise `gitLog` |
| `diff`, `show` | args | `gitDiff` |
| anything else | args | `generic` |

**npm rules.**

1. `script` = `args[1]` (or `''`) when `args[0]` is `run`. `script` = `args[0]` when `args[0]` is `test` or `start`. Otherwise `script` = `''`.
2. If `script` is `''`: filter is `generic` when `args[0]` is `ls`, otherwise `npm`. `live` is false. Stop.
3. `text` = `tools.npmScript(script)`, a space, and `args.slice(1)` joined with spaces.
4. `live = isLiveScript(script, text)`.
5. filter: `jsTest` when `script` contains `test`, else `ngBuild` when it contains `build`, else `lint` when it contains `lint`, else `npm`.

### src/native.js

Exports: `tree(cwd, args)` and `cat(cwd, args)`. Both return `{ rawBytes, text }` and throw `Error` on failure.

`tree`:

1. With `-L <n>` as the first two arguments: depth is `n` and the folder is `args[2]`. Otherwise depth is 3 and the folder is `args[0]`. Default folder: `.`.
2. If the folder does not exist or is not a folder, throw `Error('not a directory: <folder>')`.
3. The first output line is the folder as given.
4. Walk recursively. Sort entries by name with `a.name < b.name ? -1 : 1`. Each entry is one line: two spaces per level (first level = 1), the name, and `/` for folders. Go down only while the level is smaller than depth.
5. Do not print or enter folders whose name is in `NOISE_DIRS`. Remember their names.
6. Stop collecting when more than 1000 lines exist.
7. `text` = `finish(lines, 200).text`. If folders were hidden, add the line `[ktk: hidden folders: <unique sorted names joined with ", ">]`.
8. `rawBytes` = byte length of all collected lines joined with `\n`.

`cat`:

1. If there is not exactly one argument, throw `Error('usage: ktk cat <file>')`.
2. Read the file as a Buffer. On error throw `Error('cannot read <file>: <error code>')`.
3. If the first 8000 bytes contain a zero byte, `text` is `[binary file, <size> bytes]`.
4. Otherwise `lines = toLines(content)`. Remove one empty last line. `res = finish(lines, 400, 500, true)`.
5. If `res.truncated`, add the line `[ktk: shortened; the file has <lines.length> lines, read it directly for the rest]`.
6. `rawBytes` = file size.

### src/run.js

Exports: `run`, `raw`, `compose`, `execute`. Imports: `clean` from `./text`, `FILTERS` from `./filters`, `launch` and `Collector` from `./spawn`, `loadConfig` and `which` from `./context`, `createTools` from `./tools`, `plan` from `./plan`, `saveLog` and `recordStats` from `./store`, `tree` and `cat` from `./native`. **Copy exactly:**

```js
// Builds the text shown to the agent. save() stores the full output and returns its path or null.
function compose(raw, code, filterName, args, save) {
  const plain = clean(raw).trim();
  if (!plain) return '';
  const res = FILTERS[filterName](raw, args);
  let { text } = res;
  let { truncated } = res;
  if (!text) {
    if (code === 0) text = 'ok';
    else ({ text, truncated } = FILTERS.generic(raw, args));
  }
  const squash = (s) => s.replace(/\s+/g, '');
  const failedAndShortened = code !== 0 && squash(text) !== squash(plain);
  if (truncated || failedAndShortened) {
    const file = save();
    text += file ? `\n[ktk full output: ${file}]` : '\n[ktk: full output could not be saved]';
  }
  return text;
}

// Resolves to { code, buffer }. Never rejects.
function execute(spec, ctx) {
  return new Promise((resolve) => {
    const collector = new Collector();
    const child = launch(spec.exe, spec.args, {
      cwd: ctx.cwd,
      env: { ...ctx.env, ...spec.env },
      stdio: spec.live ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let done = false;
    const end = (code) => { if (!done) { done = true; resolve({ code, buffer: collector.toBuffer() }); } };
    if (!spec.live) {
      child.stdout.on('data', (d) => collector.add(d));
      child.stderr.on('data', (d) => collector.add(d));
    }
    child.on('error', (e) => { process.stderr.write(`ktk: ${e.message}\n`); end(127); });
    child.on('close', (code) => end(code === null ? 1 : code));
  });
}
```

`async run(name, args, ctx)` returns the exit code:

1. If `name` is `tree` or `cat`: call the function from `native.js` with `ctx.cwd` and `args`, print `text` plus `\n` when it is not empty, record statistics, return 0.
2. `spec = plan(name, args, createTools(ctx, loadConfig(ctx)))`.
3. If `ctx.env.KTK_DISABLED` is `'1'`, set `spec.live = true`.
4. `const { code, buffer } = await execute(spec, ctx)`.
5. If `spec.live`, return `code`.
6. `text = compose(buffer.toString('utf8'), code, spec.filter, spec.args, () => saveLog(ctx, name, buffer))`.
7. Print `text` plus `\n` when it is not empty.
8. `recordStats(ctx, { t: Date.now(), cmd: name, rawBytes: buffer.length, outBytes: Buffer.byteLength(text) })`.
9. Return `code`.

`async raw(args, ctx)` returns the exit code: with no arguments throw `Error('usage: ktk raw <command> [args]')`. Find `args[0]` with `which`. If missing throw `Error('<name> not found on PATH')`. Call `execute({ exe, args: args.slice(1), live: true }, ctx)` and return its `code`.

### src/hook.js

Export: `handleHook`. **Copy exactly:**

```js
const { rewrite } = require('./rewrite');

const SILENT = { code: 0, stdout: '', stderr: '' };

// Pure function: hook payload text in, process result out. log() receives one diagnostic line.
function handleHook(input, { deny, disabled, log }) {
  if (disabled) return SILENT;
  let data;
  try { data = JSON.parse(input.replace(/^\uFEFF/, '')); } catch { log('invalid JSON on stdin'); return SILENT; }
  const toolInput = data && typeof data === 'object' ? data.tool_input : null;
  if (!toolInput || typeof toolInput.command !== 'string') {
    // Field names only, never values.
    log(`no tool_input.command; top=${Object.keys(data || {}).join(',')}; tool_input=${Object.keys(toolInput || {}).join(',')}`);
    return SILENT;
  }
  const command = rewrite(toolInput.command);
  if (command === null) return SILENT;
  if (deny) return { code: 2, stdout: '', stderr: `Run this command instead: ${command}\n` };
  return {
    code: 0,
    stdout: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...toolInput, command } },
    }),
    stderr: '',
  };
}
```

### src/setup.js

Exports: `install`, `uninstall`, `uninstallAll`, `refresh`, `hookConfig(scriptPath, deny)`, `STEERING`. Imports: `fs`, `path`.

`hookConfig` returns this object. `<script>` is `scriptPath` with `/` instead of `\`. With `deny`, the command ends with ` hook --deny`.

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "ktk-rewrite",
      "description": "Run supported shell commands through Kiro Token Killer",
      "trigger": "PreToolUse",
      "matcher": "shell",
      "action": { "type": "command", "command": "node \"<script>\" hook" },
      "timeout": 10
    }
  ]
}
```

`STEERING` is exactly this text, ending with one line break:

```markdown
---
inclusion: always
---
# Kiro Token Killer (ktk)

- The shell is cmd.exe. Use cmd syntax. Never run powershell, pwsh or .ps1 files: company policy blocks them.
- Start these commands with `ktk`: git status, git diff, git log, git show, mvn, gradle, npm test, npm run build, npm run lint, ng build, ng lint, pytest, tsc, eslint.
- To explore files in the shell use `ktk tree`, `ktk grep -rn <text> <folder>`, `ktk find <folder> -name <pattern>` and `ktk cat <file>`.
- Maven: run `ktk mvn <goals>`. Never run mvnw or mvnw.cmd.
- Angular tests: run `ktk ng test --watch=false`.
- Never add a pipe or a redirect to these commands. ktk already shortens the output.
- If the output ends with `[ktk full output: <file>]`, read that file only when the shown lines are not enough.
- For unfiltered output run `ktk raw <command>`.
```

The path of every project install is recorded in `projects.json` in the user data folder, so that `ktk uninstall --all` can find it. Deleting only known data files is deliberate, because `KTK_HOME` may point to a folder with other content.

**Copy exactly** below `hookConfig` and `STEERING`:

```js
// Each file ktk owns inside a .kiro folder, with the text that proves ktk wrote it.
const FILES = [
  { rel: path.join('hooks', 'ktk.json'), marker: '"ktk-rewrite"', content: (script, deny) => `${JSON.stringify(hookConfig(script, deny), null, 2)}\n` },
  { rel: path.join('steering', 'ktk.md'), marker: '# Kiro Token Killer (ktk)', content: () => STEERING },
];
const DATA_FILES = ['config.json', 'stats.jsonl', 'hook-debug.log', 'projects.json'];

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

function install(ctx, scriptPath, { global, deny, dryRun }, log) {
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

function uninstall(ctx, { global, dryRun }, log) {
  const root = global ? ctx.home : ctx.cwd;
  if (removeFrom(root, dryRun, log) === 0) log(`nothing to remove in ${path.join(root, '.kiro')}`);
  if (!global && !dryRun) {
    const projects = readProjects(ctx);
    if (projects.includes(root)) writeProjects(ctx, projects.filter((p) => p !== root));
  }
}

function uninstallAll(ctx, { dryRun }, log) {
  for (const root of new Set([ctx.home, ctx.cwd, ...readProjects(ctx)])) removeFrom(root, dryRun, log);
  // Delete known files only: KTK_HOME may point to a folder with other content.
  const logs = path.join(ctx.dataDir, 'logs');
  let names = [];
  try { names = fs.readdirSync(logs).filter((n) => /^\d+-\d+-[\w-]+\.log$/.test(n)); } catch { /* no logs */ }
  const data = [...DATA_FILES.map((n) => path.join(ctx.dataDir, n)), ...names.map((n) => path.join(logs, n))].filter((f) => fs.existsSync(f));
  if (data.length > 0) log(`${dryRun ? 'would remove' : 'removed'} ${data.length} data files in ${ctx.dataDir}`);
  if (!dryRun) {
    for (const file of data) fs.rmSync(file, { force: true });
    removeIfEmpty(logs);
    removeIfEmpty(ctx.dataDir);
  }
  log('to remove the program itself, run: npm uninstall -g kiro-token-killer');
}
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

Exports: `doctorLines(ctx)` and `gainLines(ctx)`. Both return `string[]`.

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
| `ktk on PATH` | `which(ctx, 'ktk')` |

`gainLines`: with no statistics return `['no data yet']`. Otherwise a header row, one row per `cmd` sorted ascending, and a last row `TOTAL`. Columns: `command` (`padEnd(10)`), `runs` (`padStart(6)`), `raw tokens` (`padStart(12)`), `ktk tokens` (`padStart(12)`), `saved` (`padStart(8)`), joined without a separator. Tokens = `Math.round(bytes / 4)`. Saved = `Math.round((1 - out / raw) * 100) + '%'`, or `0%` when raw is 0.

### src/cli.js

Export: `main(argv, ctx = createContext())`, async, returns the exit code. `cmd = argv[0]`, `args = argv.slice(1)`.

| cmd | Action | Exit code |
|---|---|---|
| missing, `help`, `--help`, `-h` | print the help text | 0 |
| `--version` | print `version` from `package.json` | 0 |
| `hook` | see below | from `handleHook` |
| `rewrite` | print `rewrite(args.join(' '))`, or `(unchanged)` when it is `null` | 0 |
| `doctor`, `gain` | print the lines | 0 |
| `install`, `uninstall` | `setup(cmd, args, ctx)`, see below | 0 |
| `update` | `update(args, ctx)`, see below | 0, or from the refresh process |
| `init` | same as `install kiro`: `setup('install', ['kiro', ...args], ctx)` | 0 |
| `raw` | `raw(args, ctx)` | from the command |
| anything else | `run(cmd, args, ctx)` | from the tool |

Except for `hook`, catch every error, write `ktk: <message>\n` to stderr and return 1.

`hook`: put everything in one `try` block. In `catch`, return 0.

1. Read all of stdin as UTF-8.
2. If `ctx.env.KTK_DEBUG` is `'1'`, call `debugLog(ctx, input)`.
3. Call `handleHook(input, { deny: args.includes('--deny'), disabled: ctx.env.KTK_DISABLED === '1', log: (t) => debugLog(ctx, t) })`.
4. Write `stdout` and `stderr` of the result and return `code`.

`flags`, `setup` and `update`, **copy exactly:**

```js
function flags(args, allowed) {
  const bad = args.find((a) => !allowed.includes(a));
  if (bad !== undefined) throw new Error(`unknown option "${bad}"`);
  return (name) => args.includes(name);
}

const SETUP_USAGE = {
  install: 'usage: ktk install [-g] kiro [--deny] [--dry-run]',
  uninstall: 'usage: ktk uninstall [-g] kiro [--dry-run], or ktk uninstall --all [--dry-run]',
};

function setup(action, args, ctx) {
  const { install, uninstall, uninstallAll } = require('./setup');
  const has = flags(args.filter((a) => a !== 'kiro'), ['-g', '--global', '--dry-run', action === 'install' ? '--deny' : '--all']);
  const targets = args.filter((a) => a === 'kiro').length;
  const options = { global: has('-g') || has('--global'), deny: has('--deny'), dryRun: has('--dry-run') };
  const log = (line) => process.stdout.write(`${line}\n`);
  if (has('--all')) {
    if (targets > 0 || options.global) throw new Error(SETUP_USAGE.uninstall);
    uninstallAll(ctx, options, log);
    return 0;
  }
  if (targets !== 1) throw new Error(SETUP_USAGE[action]);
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
```

Load modules inside the branch that needs them, so that `ktk hook` starts fast. Never call `process.exit()`, because it can cut off output. `bin/ktk.js` sets `process.exitCode`.

Help text, **copy exactly:**

```text
ktk - Kiro Token Killer

  ktk <tool> [args]          run a tool and shorten its output
  ktk raw <command> [args]   run a command without filtering
  ktk rewrite "<command>"    show what the Kiro hook would run
  ktk install kiro           set up Kiro for this project
  ktk install -g kiro        set up Kiro for all projects of this user
  ktk uninstall kiro         remove the setup from this project
  ktk uninstall -g kiro      remove the setup for all projects of this user
  ktk uninstall --all        remove every setup and all ktk data
  ktk update                 get the newest version and refresh every setup
  ktk doctor                 show detected tools
  ktk gain                   show estimated savings
  ktk hook [--deny]          used by Kiro, reads JSON from stdin

install options: --deny (block instead of rewrite), --dry-run (write nothing)
uninstall options: --dry-run (remove nothing)
update options: --check (only show what is new), --refresh (only refresh every setup)

tools: git mvn gradle npm ng jest vitest tsc eslint prettier pytest mypy ruff pip ls tree cat find grep rg
```

## Data Models

### config.json in the user data folder

All keys are optional.

```json
{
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
{ "java": 8 }
```

### projects.json in the user data folder

An array of absolute project folders: `["C:\\work\\api"]`

### stats.jsonl

One JSON object per line: `{"t":1798270000000,"cmd":"mvn","rawBytes":52000,"outBytes":900}`

### test/vectors.json

| Section | Item | Check |
|---|---|---|
| `rewrite` | `{ in, out }` | `rewrite(in)` strictly equals `out` (`null` = no rewrite) |
| `cmdLine` | `{ exe, args, out }` or `{ exe, args, throws: true }` | `cmdLine(exe, args)` equals `out`, or throws |
| `majorVersion` | `{ in, out }` | `majorVersion(in)` equals `out` |
| `javaVersion` | `{ pom, gradle, out }` | `versionIn(pom, gradle)` equals `out` |
| `filters` | `{ name, filter, args, raw, text, truncated }` | `FILTERS[filter](raw.join('\n'), args)` deep-equals `{ text: text.join('\n'), truncated }` |
| `plan` | `{ name, args, scripts?, out }` | `plan(name, args, stubTools)` has the values in `out`. Missing `live` counts as `false`, missing `env` as `{}` |
| `hook` | `{ name, in, deny, out, logs }` | `handleHook(in, { deny, disabled: false, log })` deep-equals `out`, and `log` was called `logs` times |

`stubTools` for the `plan` section, **copy exactly** into the test:

```js
const T = 'C:\\t\\';
const stubTools = (scripts = {}) => ({
  path: (n) => `${T}${n}.${n === 'npm' ? 'cmd' : 'exe'}`,
  unix: (n) => `${T}${n}.exe`,
  maven: () => `${T}mvn.cmd`,
  mavenSettings: 'C:\\s.xml',
  javaEnv: () => ({}),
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

*For any* command line, if the Rewriter returns a rewrite, then the result contains, outside double quotes, no `<`, no `^`, no single `|` and no `>` except in `2>&1`.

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

## Error Handling

| Situation | Result |
|---|---|
| Executable or Maven missing | stderr `ktk: <name> not found; run "ktk doctor"`, exit code 1 |
| Unsupported tool name | stderr message with the `ktk raw` hint, exit code 1 |
| Forbidden character in an argument for a batch file | stderr message, exit code 1, tool not started |
| Tool cannot be started | stderr message, exit code 127 |
| Tool ended by a signal | exit code 1 |
| Full log cannot be written | last line `[ktk: full output could not be saved]`, exit code of the tool |
| Statistics cannot be written | ignored |
| Any error in `ktk hook` | no output, exit code 0 |

## Testing Strategy

- One test file per module: `test/<module>.test.js`. Put no other `.js` files in `test`.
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
