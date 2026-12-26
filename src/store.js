'use strict';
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

const logDir = (ctx) => path.join(ctx.dataDir, 'logs');
const LOG_NAME = /^\d+-([a-z][a-z0-9]{3})\.(raw|txt|tree)$/;

function listLogs(ctx) {
  try { return fs.readdirSync(logDir(ctx)).sort(); } catch { return []; }
}

// Four characters are enough for 20 saved outputs and cost the agent few tokens.
function newId(used) {
  for (;;) {
    const id = String.fromCharCode(97 + Math.floor(Math.random() * 26)) + Math.random().toString(36).slice(2, 5).padEnd(3, '0');
    if (!used.has(id)) return id;
  }
}

// Stores the unfiltered output (raw, may be null) and the complete filtered lines. Returns the id or null.
function saveOutput(ctx, raw, full, isTree) {
  try {
    fs.mkdirSync(logDir(ctx), { recursive: true });
    const id = newId(new Set(listLogs(ctx).map((n) => (LOG_NAME.exec(n) || [])[1])));
    const base = path.join(logDir(ctx), `${Date.now()}-${id}`);
    if (raw) fs.writeFileSync(`${base}.raw`, raw);
    fs.writeFileSync(`${base}.${isTree ? 'tree' : 'txt'}`, full.join('\n'));
    const names = listLogs(ctx);
    const newest = [...new Set(names.map((n) => n.replace(/\.\w+$/, '')))].slice(-20);
    for (const n of names) if (!newest.includes(n.replace(/\.\w+$/, ''))) fs.rmSync(path.join(logDir(ctx), n), { force: true });
    return id;
  } catch { return null; }
}

function readOutput(ctx, id, raw) {
  const name = listLogs(ctx).find((n) => {
    const m = LOG_NAME.exec(n);
    return m && m[1] === id && (m[2] === 'raw') === raw;
  });
  if (!name) return null;
  return { text: fs.readFileSync(path.join(logDir(ctx), name), 'utf8'), isTree: name.endsWith('.tree') };
}

function readStats(ctx) {
  let text;
  try { text = fs.readFileSync(path.join(ctx.dataDir, 'stats.jsonl'), 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}
module.exports = { debugLog, recordStats, saveOutput, readOutput, readStats };
