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
