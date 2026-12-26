'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { install, uninstall, uninstallAll, refresh, hookConfig } = require('../src/setup');

const SCRIPT = 'C:\\k\\bin\\ktk.js';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
const hookFile = (root) => path.join(root, '.kiro', 'hooks', 'ktk.json');
const steeringFile = (root) => path.join(root, '.kiro', 'steering', 'ktk.md');
const context = (o = {}) => createContext({ env: {}, home: tmp(), cwd: tmp(), ...o });
const collect = (fn) => { const lines = []; fn((l) => lines.push(l)); return lines; };
const verbs = (lines) => lines.map((l) => l.split(` ${path.parse(os.tmpdir()).root}`)[0]);

test('project install writes, reports unchanged, and dry-run writes nothing', () => {
  const ctx = context();
  assert.deepStrictEqual(verbs(collect((log) => install(ctx, SCRIPT, { dryRun: true }, log))), ['would write', 'would write']);
  assert.ok(!fs.existsSync(path.join(ctx.cwd, '.kiro')));
  assert.ok(!fs.existsSync(ctx.dataDir));
  assert.deepStrictEqual(verbs(collect((log) => install(ctx, SCRIPT, {}, log))), ['wrote', 'wrote']);
  assert.deepStrictEqual(verbs(collect((log) => install(ctx, SCRIPT, {}, log))), ['unchanged', 'unchanged']);
  assert.strictEqual(JSON.parse(fs.readFileSync(hookFile(ctx.cwd), 'utf8')).hooks[0].action.command, 'node "C:/k/bin/ktk.js" hook');
  assert.ok(!fs.existsSync(hookFile(ctx.home)));
});

test('deny adds the option to the hook command', () => {
  assert.strictEqual(hookConfig(SCRIPT, true).hooks[0].action.command, 'node "C:/k/bin/ktk.js" hook --deny');
});

test('global install and uninstall only touch the home folder', () => {
  const ctx = context();
  const other = path.join(ctx.home, '.kiro', 'steering', 'mine.md');
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.writeFileSync(other, 'mine');
  install(ctx, SCRIPT, { global: true }, () => {});
  assert.ok(fs.existsSync(hookFile(ctx.home)) && fs.existsSync(steeringFile(ctx.home)));
  assert.ok(!fs.existsSync(path.join(ctx.cwd, '.kiro')));
  uninstall(ctx, { global: true, dryRun: true }, () => {});
  assert.ok(fs.existsSync(hookFile(ctx.home)));
  uninstall(ctx, { global: true }, () => {});
  assert.ok(!fs.existsSync(hookFile(ctx.home)) && !fs.existsSync(steeringFile(ctx.home)));
  assert.strictEqual(fs.readFileSync(other, 'utf8'), 'mine');
  assert.match(collect((log) => uninstall(ctx, { global: true }, log))[0], /^nothing to remove/);
});

test('files that ktk did not create are never overwritten or removed', () => {
  const ctx = context();
  fs.mkdirSync(path.dirname(steeringFile(ctx.cwd)), { recursive: true });
  fs.writeFileSync(steeringFile(ctx.cwd), 'mine');
  assert.throws(() => install(ctx, SCRIPT, {}, () => {}), /not created by ktk/);
  assert.ok(!fs.existsSync(hookFile(ctx.cwd)));
  assert.match(collect((log) => uninstall(ctx, {}, log))[0], /^kept /);
  assert.strictEqual(fs.readFileSync(steeringFile(ctx.cwd), 'utf8'), 'mine');
});

test('uninstall --all covers every recorded project and only known data files', () => {
  const first = context();
  const second = context({ home: first.home });
  const gone = context({ home: first.home });
  for (const ctx of [first, second, gone]) install(ctx, SCRIPT, {}, () => {});
  install(first, SCRIPT, { global: true }, () => {});
  fs.rmSync(gone.cwd, { recursive: true });
  fs.mkdirSync(path.join(first.dataDir, 'logs'));
  fs.writeFileSync(path.join(first.dataDir, 'logs', '1-abcd-0123456789ab.raw'), 'x');
  fs.writeFileSync(path.join(first.dataDir, 'config.json'), '{}');
  const keep = path.join(first.dataDir, 'keep.txt');
  fs.writeFileSync(keep, 'x');

  const outside = context({ home: first.home });
  uninstallAll(outside, { dryRun: true }, () => {});
  assert.ok(fs.existsSync(hookFile(second.cwd)) && fs.existsSync(path.join(first.dataDir, 'config.json')));
  const lines = collect((log) => uninstallAll(outside, {}, log));
  for (const root of [first.home, first.cwd, second.cwd]) assert.ok(!fs.existsSync(hookFile(root)), root);
  assert.deepStrictEqual(fs.readdirSync(first.dataDir), ['keep.txt']);
  assert.match(lines[lines.length - 1], /npm uninstall -g kiro-token-killer/);
  fs.rmSync(keep);
  uninstallAll(outside, {}, () => {});
  assert.ok(!fs.existsSync(first.dataDir));
});

test('a damaged project list is ignored', () => {
  const ctx = context();
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  fs.writeFileSync(path.join(ctx.dataDir, 'projects.json'), '{bad');
  install(ctx, SCRIPT, {}, () => {});
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'projects.json'), 'utf8')), [ctx.cwd]);
});

test('refresh rewrites existing setups and keeps the deny option', () => {
  const ctx = context();
  const project = context({ home: ctx.home });
  install(ctx, SCRIPT, { global: true, deny: true }, () => {});
  install(project, SCRIPT, {}, () => {});
  fs.writeFileSync(steeringFile(project.cwd), '# Kiro Token Killer (ktk)\nold');
  refresh(ctx, 'D:\\new\\bin\\ktk.js', () => {});
  const command = (root) => JSON.parse(fs.readFileSync(hookFile(root), 'utf8')).hooks[0].action.command;
  assert.strictEqual(command(ctx.home), 'node "D:/new/bin/ktk.js" hook --deny');
  assert.strictEqual(command(project.cwd), 'node "D:/new/bin/ktk.js" hook');
  assert.match(fs.readFileSync(steeringFile(project.cwd), 'utf8'), /inclusion: always/);
  assert.ok(!fs.existsSync(path.join(ctx.cwd, '.kiro')));
  assert.match(collect((log) => refresh(context(), SCRIPT, log))[0], /^no Kiro setup found/);
});
