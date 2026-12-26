'use strict';
const path = require('path');
const { createContext } = require('./context');

const HELP = `ktk - Kiro Token Killer

  ktk <tool> [args]            run a tool and shorten its output
  ktk raw <command> [args]     run a command without filtering
  ktk rewrite "<command>"      show what the Kiro hook would run
  ktk init [--deny] [--dry-run]  write the Kiro hook and steering file into this project
  ktk doctor                   show detected tools
  ktk gain                     show estimated savings
  ktk hook [--deny]            used by Kiro, reads JSON from stdin

tools: git mvn gradle npm ng jest vitest tsc eslint prettier pytest mypy ruff pip ls tree cat find grep rg
`;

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

async function hook(args, ctx) {
  try {
    const { handleHook } = require('./hook');
    const { debugLog } = require('./store');
    const input = await readStdin();
    if (ctx.env.KTK_DEBUG === '1') debugLog(ctx, input);
    const res = handleHook(input, { deny: args.includes('--deny'), disabled: ctx.env.KTK_DISABLED === '1', log: (t) => debugLog(ctx, t) });
    process.stdout.write(res.stdout);
    process.stderr.write(res.stderr);
    return res.code;
  } catch { return 0; } // a bug in ktk must never block Kiro
}

async function main(argv, ctx = createContext()) {
  const [cmd, ...args] = argv;
  const print = (lines) => { process.stdout.write(`${lines.join('\n')}\n`); return 0; };
  if (cmd === 'hook') return hook(args, ctx);
  try {
    switch (cmd) {
      case undefined: case 'help': case '--help': case '-h': process.stdout.write(HELP); return 0;
      case '--version': return print([require('../package.json').version]);
      case 'rewrite': return print([require('./rewrite').rewrite(args.join(' ')) || '(unchanged)']);
      case 'doctor': return print(require('./report').doctorLines(ctx));
      case 'gain': return print(require('./report').gainLines(ctx));
      case 'init': {
        const has = flags(args, ['--deny', '--dry-run']);
        require('./init').init(ctx.cwd, path.resolve(__dirname, '..', 'bin', 'ktk.js'),
          { deny: has('--deny'), dryRun: has('--dry-run') }, (l) => process.stdout.write(`${l}\n`));
        return 0;
      }
      case 'raw': return await require('./run').raw(args, ctx);
      default: return await require('./run').run(cmd, args, ctx);
    }
  } catch (e) {
    process.stderr.write(`ktk: ${e.message}\n`);
    return 1;
  }
}
module.exports = { main, HELP };
