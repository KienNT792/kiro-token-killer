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

function saveLog(ctx, name, buffer) {
  try {
    const dir = path.join(ctx.dataDir, 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${Date.now()}-${process.pid}-${name}.log`);
    fs.writeFileSync(file, buffer);
    const logs = fs.readdirSync(dir).filter((f) => f.endsWith('.log')).sort();
    for (const old of logs.slice(0, -20)) fs.rmSync(path.join(dir, old), { force: true });
    return file.replace(/\\/g, '/');
  } catch { return null; }
}

function readStats(ctx) {
  let text;
  try { text = fs.readFileSync(path.join(ctx.dataDir, 'stats.jsonl'), 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
}
module.exports = { debugLog, recordStats, saveLog, readStats };
