'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vectors = require('./vectors.json');
const { plan } = require('../src/plan');

const T = 'C:\\t\\';
const stubTools = (scripts = {}) => ({
  path: (n) => `${T}${n}.${n === 'npm' ? 'cmd' : 'exe'}`,
  unix: (n) => `${T}${n}.exe`,
  maven: () => `${T}mvn.cmd`,
  mavenSettings: 'C:\\s.xml',
  buildEnv: () => ({}),
  npmScript: (n) => scripts[n] || '',
  nodeBin: (n) => `${T}${n}.cmd`,
  python: () => `${T}python.exe`,
  gradle: () => `${T}gradlew.bat`,
});

for (const v of vectors.plan) {
  test(`plan ${v.name} ${v.args.join(' ')} ${JSON.stringify(v.scripts || {})}`, () => {
    const p = plan(v.name, v.args, stubTools(v.scripts));
    const got = { exe: p.exe, args: p.args, filter: p.filter, live: Boolean(p.live), env: p.env || {} };
    assert.deepStrictEqual(got, { env: {}, ...v.out });
  });
}
test('plan falls back to npx when the tool is not installed', () => {
  const p = plan('tsc', ['--noEmit'], { ...stubTools(), nodeBin: () => null });
  assert.deepStrictEqual([p.exe, p.args], ['C:\\t\\npx.exe', ['tsc', '--noEmit']]);
});
test('plan rejects unknown tools', () => assert.throws(() => plan('foo', [], stubTools()), /unsupported command/));
