'use strict';
const { gitSubIndex, isWatch } = require('./rewrite');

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

function planGit(args, tools) {
  const exe = tools.path('git');
  const at = gitSubIndex(args);
  const head = args.slice(0, at + 1);
  const rest = args.slice(at + 1);
  if (args[at] === 'status' && rest.length === 0) return { exe, args: [...head, '--porcelain=v1', '--branch'], filter: 'gitStatus' };
  if (args[at] === 'log') {
    const extra = [];
    if (!rest.some((a) => LOG_HAS_FORMAT.test(a))) extra.push('--pretty=format:%h %ad %an: %s', '--date=short');
    if (!rest.some((a) => LOG_HAS_LIMIT.test(a))) extra.push('--max-count=20');
    return { exe, args: [...head, ...extra, ...rest], filter: rest.some((a) => /^(-p|--patch)$/.test(a)) ? 'gitDiff' : 'gitLog' };
  }
  if (args[at] === 'diff' || args[at] === 'show') return { exe, args, filter: 'gitDiff' };
  return { exe, args, filter: 'generic' };
}

function planNpm(args, tools) {
  const exe = tools.path('npm');
  const script = args[0] === 'run' ? args[1] || '' : (args[0] === 'test' || args[0] === 'start' ? args[0] : '');
  if (!script) return { exe, args, filter: args[0] === 'ls' ? 'generic' : 'npm' };
  const text = `${tools.npmScript(script)} ${args.slice(1).join(' ')}`;
  const live = isLiveScript(script, text);
  let filter = 'npm';
  if (/test/.test(script)) filter = 'jsTest';
  else if (/build/.test(script)) filter = 'ngBuild';
  else if (/lint/.test(script)) filter = 'lint';
  return { exe, args, filter, live };
}

function plan(name, args, tools) {
  const noglob = { MSYS: 'noglob' };
  switch (name) {
    case 'git': return planGit(args, tools);
    case 'mvn': return {
      exe: tools.maven(),
      args: ['-B', '-Dstyle.color=never', ...(tools.mavenSettings ? ['-s', tools.mavenSettings] : []), ...args],
      filter: 'maven', env: tools.javaEnv('maven'),
      live: args.some((a) => MVN_LIVE.test(a)),
    };
    case 'gradle': return {
      exe: tools.gradle(), args: ['--console=plain', ...args], filter: 'gradle', env: tools.javaEnv('gradle'),
      live: args.some((a) => GRADLE_LIVE.test(a)),
    };
    case 'npm': return planNpm(args, tools);
    case 'ng': return {
      exe: tools.nodeBin('ng'), args, filter: args[0] === 'test' ? 'jsTest' : args[0] === 'lint' ? 'lint' : 'ngBuild',
      live: args[0] === 'serve' || isWatch(args) || (args[0] === 'test' && !args.some((a) => NO_WATCH.test(a))),
    };
    case 'jest': return { exe: tools.nodeBin('jest'), args, filter: 'jsTest', live: isWatch(args) };
    case 'vitest': return { exe: tools.nodeBin('vitest'), args, filter: 'jsTest', live: isWatch(args) || !(args[0] === 'run' || args.includes('--run')) };
    case 'tsc': case 'eslint': case 'prettier': return { exe: tools.nodeBin(name), args, filter: 'lint', live: name === 'tsc' && isWatch(args) };
    case 'pytest': return { exe: tools.python(), args: ['-m', 'pytest', ...args], filter: 'pytest' };
    case 'mypy': return { exe: tools.python(), args: ['-m', 'mypy', ...args], filter: 'lint' };
    case 'pip': return { exe: tools.python(), args: ['-m', 'pip', ...args], filter: 'pip' };
    case 'ruff': return { exe: tools.path('ruff'), args, filter: 'lint', live: isWatch(args) };
    case 'ls': return { exe: tools.unix('ls'), args, filter: 'ls' };
    case 'find': return { exe: tools.unix('find'), args, filter: 'find', env: noglob };
    case 'grep': return { exe: tools.unix('grep'), args, filter: 'search', env: noglob };
    case 'rg': return { exe: tools.path('rg'), args: ['--line-number', '--no-heading', '--color=never', ...args], filter: 'search' };
    default: throw new Error(`unsupported command "${name}"; use "ktk raw ${name} ..."`);
  }
}
module.exports = { plan };
