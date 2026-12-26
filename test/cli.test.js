'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BIN = path.join(__dirname, '..', 'bin', 'ktk.js');
const windows = { skip: process.platform !== 'win32' && 'needs Windows' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
const cwd = tmp();
const home = tmp();
const userHome = tmp();
const ktk = (args, { env = {}, input = '' } = {}) => spawnSync(process.execPath, [BIN, ...args], {
  cwd, input, encoding: 'utf8', env: { ...process.env, KTK_HOME: home, HOME: userHome, USERPROFILE: userHome, ...env },
});

test('git status on a clean repository', windows, () => {
  spawnSync('git', ['init', '-q'], { cwd });
  const r = ktk(['git', 'status']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /clean/);
});

test('batch files get exact arguments and return their exit code', windows, () => {
  fs.writeFileSync(path.join(cwd, 'gradlew.bat'), ['@echo off', 'echo error: %*', 'exit /b 3'].join('\r\n'));
  const r = ktk(['gradle', 'test', 'a b']);
  assert.strictEqual(r.status, 3, r.stderr);
  assert.match(r.stdout, /"a b"/);
  assert.match(r.stdout, /--console=plain/);
  assert.strictEqual(ktk(['gradle', 'test'], { env: { KTK_DISABLED: '1' } }).status, 3);
  const bad = ktk(['gradle', 'test', '%PATH%']);
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /not supported for batch files/);
});

test('Git for Windows tools receive patterns unexpanded', windows, () => {
  const dir = tmp();
  for (const n of ['a.java', 'b.java']) fs.writeFileSync(path.join(dir, n), 'needle\n');
  const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: home } });
  const found = run(['find', '.', '-name', '*.java']);
  assert.strictEqual(found.status, 0, found.stdout + found.stderr);
  assert.match(found.stdout, /a\.java[\s\S]*b\.java|b\.java[\s\S]*a\.java/);
  assert.match(run(['grep', '-rn', 'needle', '.']).stdout, /a\.java:1:needle/);
  assert.match(run(['ls']).stdout, /a\.java/);
});

test('hook', () => {
  const ok = ktk(['hook'], { input: '{"tool_input":{"command":"git status"}}' });
  assert.strictEqual(ok.status, 0);
  assert.match(ok.stdout, /ktk git status/);
  const bad = ktk(['hook'], { input: 'x' });
  assert.strictEqual(bad.status, 0);
  assert.strictEqual(bad.stdout, '');
  ktk(['hook'], { input: 'PAYLOAD', env: { KTK_DEBUG: '1' } });
  assert.match(fs.readFileSync(path.join(home, 'hook-debug.log'), 'utf8'), /PAYLOAD/);
});

test('install and uninstall through the command line', () => {
  const hookFile = (root) => path.join(root, '.kiro', 'hooks', 'ktk.json');
  assert.strictEqual(ktk(['install', '-g', 'kiro']).status, 0);
  assert.ok(fs.existsSync(hookFile(userHome)));
  assert.strictEqual(ktk(['install', 'kiro']).status, 0);
  assert.ok(fs.existsSync(hookFile(cwd)));
  assert.strictEqual(ktk(['uninstall', '-g', 'kiro']).status, 0);
  assert.ok(!fs.existsSync(hookFile(userHome)));
  assert.ok(fs.existsSync(hookFile(cwd)));
  assert.strictEqual(ktk(['uninstall', '--all']).status, 0);
  assert.ok(!fs.existsSync(hookFile(cwd)));
});

test('update --refresh repairs an installed hook', () => {
  const file = path.join(userHome, '.kiro', 'hooks', 'ktk.json');
  ktk(['install', '-g', 'kiro']);
  const expected = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, expected.replace('bin/ktk.js', 'old/ktk.js'));
  assert.strictEqual(ktk(['update', '--refresh']).status, 0);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), expected);
  ktk(['uninstall', '--all']);
});

test('exit codes and rewrite', () => {
  for (const args of [['nope'], ['init', '--x'], ['install'], ['install', '-g'], ['install', 'cursor'], ['uninstall'], ['uninstall', '--all', 'kiro'], ['update', '--x'], ['update', '--check', '--refresh']]) assert.strictEqual(ktk(args).status, 1);
  for (const args of [['doctor'], ['gain'], ['--help'], ['--version']]) assert.strictEqual(ktk(args).status, 0);
  assert.strictEqual(ktk(['rewrite', 'mvn test']).stdout, 'ktk mvn test\n');
  assert.strictEqual(ktk(['rewrite', 'dir']).stdout, '(unchanged)\n');
});
