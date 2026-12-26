'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../src/context');
const { createTools } = require('../src/tools');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

test('project executables win over PATH', () => {
  const root = tmp();
  const cwd = path.join(root, 'a', 'b');
  const bin = tmp();
  put(path.join(bin, 'python.exe'));
  put(path.join(bin, 'gradle.bat'));
  const ng = put(path.join(root, 'node_modules', '.bin', 'ng.cmd'));
  const python = put(path.join(cwd, '.venv', 'Scripts', 'python.exe'));
  const wrapper = put(path.join(cwd, 'gradlew.bat'));
  const tools = createTools(createContext({ env: { PATH: bin }, home: tmp(), cwd }), { java: null, maven: {}, jdks: {} });
  assert.strictEqual(tools.python(), python);
  assert.strictEqual(tools.nodeBin('ng'), ng);
  assert.strictEqual(tools.gradle(), wrapper);
  assert.throws(() => tools.path('nope'), { message: 'nope not found; run "ktk doctor"' });
  assert.strictEqual(tools.npmScript('build'), '');
  put(path.join(cwd, 'package.json'), '{"scripts":{"build":"x"}}');
  assert.strictEqual(tools.npmScript('build'), 'x');
  put(path.join(cwd, 'web', 'package.json'), '{"scripts":{"build":"y"}}');
  assert.strictEqual(tools.npmScript('build', 'web'), 'y');
  assert.strictEqual(tools.nodeBin('tsc'), null);
});
