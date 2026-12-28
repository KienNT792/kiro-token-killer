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
