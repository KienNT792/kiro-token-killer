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
// "--part": the command is one of several in a line, so the line as a whole is reported by "ktk mark".
async function main(argv, ctx = createContext()) {
  const { sendsMarks, OUTPUT_STARTS, finished } = require('./terminal');
  const part = argv[0] === '--part';
  const marks = !part && argv[0] !== 'hook' && sendsMarks(ctx.env, process.stdout.isTTY);
  if (marks) process.stdout.write(OUTPUT_STARTS);
  if (argv[0] === 'mark') {
    // Kiro needs a moment to start listening. The output of a very fast command would be lost.
    if (marks) await new Promise((r) => setTimeout(r, 100));
    return 0;
  }
  const code = await dispatch(part ? argv.slice(1) : argv, ctx);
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
