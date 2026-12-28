'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext, loadConfig, readJson, which, gitRoot, unixTool } = require('../src/context');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

const context = (env = {}) => createContext({ env, home: tmp(), cwd: tmp() });

test('which skips WindowsApps and relative entries, prefers .cmd over no extension', () => {
  const root = tmp();
  const apps = path.join(root, 'Microsoft', 'WindowsApps');
  const bin = path.join(root, 'bin');
  put(path.join(apps, 'python.exe'));
  put(path.join(bin, 'npm'));
  const npm = put(path.join(bin, 'npm.cmd'));
  const ctx = context({ PATH: [apps, 'relative', bin].join(path.delimiter) });
  assert.strictEqual(which(ctx, 'python'), null);
  assert.strictEqual(which(ctx, 'npm'), npm);
});

test('gitRoot and unixTool use the Git installation', () => {
  const root = tmp();
  put(path.join(root, 'cmd', 'git.exe'));
  const ls = put(path.join(root, 'usr', 'bin', 'ls.exe'));
  const ctx = context({ PATH: path.join(root, 'cmd') });
  assert.strictEqual(gitRoot(ctx), root);
  assert.strictEqual(unixTool(ctx, 'ls'), ls);
});

test('project configuration can only set java and mode', () => {
  const ctx = context();
  put(path.join(ctx.dataDir, 'config.json'), '\uFEFF{"java":17,"maven":{"settings":"s"}}');
  put(path.join(ctx.cwd, '.ktk.json'), '{"java":"8","mode":"mask-only","maven":{"home":"evil"}}');
  assert.deepStrictEqual(loadConfig(ctx), { java: 8, mode: 'mask-only', shell: null, maven: { settings: 's' }, jdks: {} });
  put(path.join(ctx.cwd, '.ktk.json'), '{"mode":"off"}');
  assert.strictEqual(loadConfig(ctx).mode, 'filter');
});

test('readJson ignores invalid files', () => {
  assert.deepStrictEqual(readJson(put(path.join(tmp(), 'a.json'), '{bad')), {});
});
