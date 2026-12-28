'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const t = require('../src/terminal');
const { install, uninstall } = require('../src/setup');
const { doctorLines } = require('../src/report');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
const setting = { [t.KEY]: { PROMPT: t.PROMPT } };
const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('the setting is added and removed without changing other text', () => {
  const texts = ['{}', '{\n}\n', '{\n  "a": 1\n}\n', '{\r\n  "a": 1\r\n}\r\n', '{"a":1}', '\uFEFF{\n  "a": 1\n}', '// my { settings\n/* { */ {\n  // first\n  "a": { "b": "]633" }\n}\n'];
  for (const text of texts) {
    const next = t.addSetting(text);
    const value = JSON.parse(withoutComments(next).replace(/^\uFEFF/, ''));
    assert.deepStrictEqual(value[t.KEY], setting[t.KEY], text);
    assert.strictEqual('a' in value, text.includes('"a"'));
    assert.strictEqual(t.addSetting(next), next);
    assert.strictEqual(t.removeSetting(next).replace(/\s/g, ''), text.replace(/\s/g, ''));
  }
  assert.deepStrictEqual(JSON.parse(t.addSetting('')), setting);
  assert.strictEqual(t.addSetting(`{ "${t.KEY}": { "A": "1" } }`), null);
  assert.strictEqual(t.addSetting('[]'), null);
});

test('install --terminal, doctor and uninstall', () => {
  const home = tmp();
  const ctx = { env: { APPDATA: path.join(home, 'AppData') }, home, cwd: tmp(), dataDir: path.join(home, '.ktk') };
  const file = t.settingsFile(ctx);
  const doctor = () => doctorLines(ctx).find((l) => l.startsWith('kiro terminal'));
  const options = { global: true, deny: false, dryRun: false, terminal: true };
  const log = [];
  assert.throws(() => install(ctx, 'C:\\ktk.js', options, () => {}), /does not use Command Prompt/);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const original = '{\n  // terminal\n  "terminal.integrated.defaultProfile.windows": "Command Prompt"\n}\n';
  fs.writeFileSync(file, original);
  assert.deepStrictEqual(t.kiroTerminal(ctx), { cmd: true, marks: false, name: 'Command Prompt' });
  assert.match(doctor(), /LOSES OUTPUT/);
  install(ctx, 'C:\\ktk.js', { ...options, terminal: false }, (l) => log.push(l));
  assert.match(log.join('\n'), /fix it with: ktk install -g kiro --terminal/);
  install(ctx, 'C:\\ktk.js', { ...options, dryRun: true }, (l) => log.push(l));
  assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
  install(ctx, 'C:\\ktk.js', options, (l) => log.push(l));
  assert.deepStrictEqual(t.kiroTerminal(ctx), { cmd: true, marks: true, name: 'Command Prompt' });
  assert.match(doctor(), /reports the end of commands/);
  assert.match(log.pop(), /restart Kiro/);
  uninstall(ctx, { global: true, dryRun: false }, () => {});
  assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
});

test('the shell is taken from the project, the user settings or config.json', () => {
  const home = tmp();
  const ctx = { env: { APPDATA: home }, cwd: tmp() };
  const write = (file, profile) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `{\n"terminal.integrated.defaultProfile.windows": "${profile}"\n}`); };
  assert.strictEqual(t.kiroTerminal(ctx).cmd, false);
  assert.strictEqual(t.kiroTerminal(ctx, { shell: 'cmd' }).cmd, true);
  write(t.settingsFile(ctx), 'Git Bash');
  assert.strictEqual(t.kiroTerminal(ctx).cmd, false);
  write(path.join(ctx.cwd, '.vscode', 'settings.json'), 'Command Prompt');
  assert.strictEqual(t.kiroTerminal(ctx).cmd, true);
  assert.strictEqual(t.kiroTerminal(ctx, { shell: 'other' }).cmd, false);
});

test('marks depend on the terminal of the process', () => {
  const prompt = t.PROMPT;
  assert.strictEqual(t.sendsMarks({ PROMPT: prompt }, true), true);
  assert.strictEqual(t.sendsMarks({ PROMPT: prompt }, false), false);
  assert.strictEqual(t.sendsMarks({ PROMPT: prompt, MSYSTEM: 'MINGW64' }, true), false);
  assert.strictEqual(t.sendsMarks({ PROMPT: '$P$G' }, true), false);
  assert.strictEqual(t.losesOutput({ TERM_PROGRAM: 'kiro', PROMPT: '$P$G' }, true), true);
  assert.strictEqual(t.losesOutput({ TERM_PROGRAM: 'kiro', PROMPT: prompt }, true), false);
  assert.strictEqual(t.losesOutput({ TERM_PROGRAM: 'kiro' }, true), false);
  assert.strictEqual(t.losesOutput({ PROMPT: '$P$G' }, true), false);
});
