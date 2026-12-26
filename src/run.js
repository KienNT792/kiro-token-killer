'use strict';
const { clean } = require('./text');
const { FILTERS } = require('./filters');
const { launch, Collector } = require('./spawn');
const { loadConfig, which } = require('./context');
const { createTools } = require('./tools');
const { plan } = require('./plan');
const { saveLog, recordStats } = require('./store');
const native = require('./native');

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

async function run(name, args, ctx) {
  if (name === 'tree' || name === 'cat') {
    const { rawBytes, text } = native[name](ctx.cwd, args);
    if (text) process.stdout.write(`${text}\n`);
    recordStats(ctx, { t: Date.now(), cmd: name, rawBytes, outBytes: Buffer.byteLength(text) });
    return 0;
  }
  const spec = plan(name, args, createTools(ctx, loadConfig(ctx)));
  if (ctx.env.KTK_DISABLED === '1') spec.live = true;
  const { code, buffer } = await execute(spec, ctx);
  if (spec.live) return code;
  const text = compose(buffer.toString('utf8'), code, spec.filter, spec.args, () => saveLog(ctx, name, buffer));
  if (text) process.stdout.write(`${text}\n`);
  recordStats(ctx, { t: Date.now(), cmd: name, rawBytes: buffer.length, outBytes: Buffer.byteLength(text) });
  return code;
}

async function raw(args, ctx) {
  if (args.length === 0) throw new Error('usage: ktk raw <command> [args]');
  const exe = which(ctx, args[0]);
  if (!exe) throw new Error(`${args[0]} not found on PATH`);
  return (await execute({ exe, args: args.slice(1), live: true }, ctx)).code;
}
module.exports = { run, raw, compose, execute };
