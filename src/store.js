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
