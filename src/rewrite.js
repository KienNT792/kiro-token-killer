'use strict';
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
module.exports = { rewrite, gitSubIndex, isWatch };
