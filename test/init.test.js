'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { init, hookConfig } = require('../src/init');

const SCRIPT = 'C:\\k\\bin\\ktk.js';

test('init writes, then reports unchanged, and dry-run writes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
  const logs = [];
  const go = (options) => init(dir, SCRIPT, options, (l) => logs.push(l));
  go({ dryRun: true });
  assert.ok(!fs.existsSync(path.join(dir, '.kiro')));
  go({});
  go({});
  assert.deepStrictEqual(logs.map((l) => l.split(' .kiro')[0]), ['would write', 'would write', 'wrote', 'wrote', 'unchanged', 'unchanged']);
  const hook = JSON.parse(fs.readFileSync(path.join(dir, '.kiro', 'hooks', 'ktk.json'), 'utf8'));
  assert.strictEqual(hook.hooks[0].action.command, 'node "C:/k/bin/ktk.js" hook');
});

test('deny adds the option to the hook command', () => {
  assert.strictEqual(hookConfig(SCRIPT, true).hooks[0].action.command, 'node "C:/k/bin/ktk.js" hook --deny');
});
