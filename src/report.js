'use strict';
const path = require('path');
const { loadConfig, which, gitRoot, isFile } = require('./context');
const { findMaven, findJdks, requiredJava } = require('./java');
const { readStats } = require('./store');
const { createMasker } = require('./mask');
const { kiroTerminal, sendsMarks, losesOutput } = require('./terminal');

// Only a process inside the terminal can see whether Kiro applied the setting.
function terminalState(ctx, cfg, isTTY = process.stdout.isTTY) {
  const { cmd, marks, name } = kiroTerminal(ctx, cfg);
  if (!cmd) return `${name || 'default'} (not Command Prompt)`;
  if (!marks) return 'Command Prompt, LOSES OUTPUT after one second; run "ktk install -g kiro --terminal"';
  if (losesOutput(ctx.env, isTTY)) return 'Command Prompt, setting not active yet; restart Kiro';
  return `Command Prompt, reports the end of commands${sendsMarks(ctx.env, isTTY) ? ' (active here)' : ''}`;
}

function doctorLines(ctx) {
  const cfg = loadConfig(ctx);
  let maven;
  try { const m = findMaven(ctx, cfg); maven = m && `${m.exe} (${m.source})`; } catch (e) { maven = `ERROR ${e.message}`; }
  let masking;
  try { masking = `on, ${createMasker(ctx).ruleCount} company rules`; } catch (e) { masking = `ERROR ${e.message}`; }
  const jdks = Object.entries(findJdks(ctx, cfg)).map(([v, h]) => `${v}=${h}`).join('; ');
  const hookIn = (root) => { const file = path.join(root, '.kiro', 'hooks', 'ktk.json'); return isFile(file) && file; };
  const rows = [
    ['node', process.version], ['git', which(ctx, 'git')], ['git unix tools', gitRoot(ctx)], ['maven', maven],
    ['gradle', isFile(path.join(ctx.cwd, 'gradlew.bat')) ? 'gradlew.bat' : which(ctx, 'gradle')],
    ['npm', which(ctx, 'npm')], ['python', which(ctx, 'python') || which(ctx, 'py')], ['ruff', which(ctx, 'ruff')], ['rg', which(ctx, 'rg')],
    ['JAVA_HOME', ctx.env.JAVA_HOME], ['jdks', jdks], ['project java', cfg.java || requiredJava(ctx.cwd)],
    ['hook (project)', hookIn(ctx.cwd)],
    ['hook (global)', hookIn(ctx.home)],
    ['kiro terminal', terminalState(ctx, cfg)],
    ['mode', cfg.mode], ['masking', masking],
    ['ktk on PATH', which(ctx, 'ktk')],
  ];
  return rows.map(([k, v]) => `${k.padEnd(15)} ${v || 'NOT FOUND'}`);
}

function gainLines(ctx) {
  const totals = new Map();
  const add = (key, r) => {
    const s = totals.get(key) || { runs: 0, raw: 0, out: 0 };
    s.runs++; s.raw += r.rawBytes; s.out += r.outBytes;
    totals.set(key, s);
  };
  const stats = readStats(ctx);
  if (stats.length === 0) return ['no data yet'];
  for (const r of [...stats].sort((a, b) => (a.cmd < b.cmd ? -1 : 1))) add(r.cmd, r);
  for (const r of stats) add('TOTAL', r);
  const row = (c) => `${c[0].padEnd(10)}${c[1].padStart(6)}${c[2].padStart(12)}${c[3].padStart(12)}${c[4].padStart(8)}`;
  return [
    row(['command', 'runs', 'raw tokens', 'ktk tokens', 'saved']),
    ...[...totals].map(([k, s]) => row([k, String(s.runs), String(Math.round(s.raw / 4)), String(Math.round(s.out / 4)),
      `${s.raw ? Math.round((1 - s.out / s.raw) * 100) : 0}%`])),
  ];
}
// How often the agent had to fetch output again after ktk shortened it. This costs an extra model turn.
function countRecovery(stats) {
  const count = { runs: 0, cut: 0, show: 0, raw: 0, rerun: 0 };
  const last = new Map(); // key -> time of the last shortened run
  for (const r of stats) {
    if (r.cmd === 'show') { count.show++; continue; }
    if (r.cmd === 'raw') { if (last.size > 0) count.raw++; continue; }
    count.runs++;
    const before = last.get(r.key);
    if (before !== undefined && r.t - before <= 120000) count.rerun++;
    if (r.cut) { count.cut++; last.set(r.key, r.t); } else last.delete(r.key);
  }
  return { ...count, total: count.show + count.raw + count.rerun };
}

function recoveryLines(ctx) {
  const c = countRecovery(readStats(ctx));
  if (c.runs === 0) return ['no data yet'];
  return [
    `tool commands          ${c.runs}`,
    `shortened outputs      ${c.cut}`,
    `fetched again          ${c.total} (ktk show ${c.show}, ktk raw ${c.raw}, same command within 2 minutes ${c.rerun})`,
    `recovery rate          ${Math.round((c.total / c.runs) * 1000) / 10}% of all tool commands`,
  ];
}
module.exports = { doctorLines, gainLines, countRecovery, recoveryLines };
