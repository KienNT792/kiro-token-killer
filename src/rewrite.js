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
