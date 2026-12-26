'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { updateClone } = require('../src/update');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const release = (dir, version, node = '>=18') => {
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version, engines: { node } }));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', `release ${version}`);
};
const setup = () => {
  const origin = tmp();
  git(origin, 'init', '-q', '-b', 'main');
  release(origin, '1.0.0');
  const clone = path.join(tmp(), 'clone');
  git(origin, 'clone', '-q', origin, clone);
  return { origin, clone };
};
const version = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
const update = (dir, check = false) => { const lines = []; return { changed: updateClone('git', dir, { check }, (l) => lines.push(l)), text: lines.join('\n') }; };

test('update reports, then fast-forwards, then is up to date', () => {
  const { origin, clone } = setup();
  assert.match(update(clone).text, /1\.0\.0 is up to date/);
  release(origin, '1.1.0');
  const check = update(clone, true);
  assert.strictEqual(check.changed, false);
  assert.match(check.text, /update available: 1\.0\.0 -> 1\.1\.0, 1 new commits[\s\S]*release 1\.1\.0/);
  assert.strictEqual(version(clone), '1.0.0');
  assert.strictEqual(update(clone).changed, true);
  assert.strictEqual(version(clone), '1.1.0');
  assert.strictEqual(update(clone).changed, false);
});

test('update never touches local work', () => {
  const { origin, clone } = setup();
  release(origin, '1.1.0');
  fs.writeFileSync(path.join(clone, 'package.json'), '{"version":"mine"}');
  assert.throws(() => update(clone), /local changes/);
  assert.strictEqual(version(clone), 'mine');
  release(clone, 'mine-committed');
  assert.throws(() => update(clone), /local commits/);
  assert.strictEqual(version(clone), 'mine-committed');
});

test('update refuses a version that needs a newer Node.js', () => {
  const { origin, clone } = setup();
  release(origin, '2.0.0', '>=99');
  assert.throws(() => update(clone), /needs Node\.js 99/);
  assert.strictEqual(version(clone), '1.0.0');
});

test('update explains errors', () => {
  assert.throws(() => update(tmp()), /not a git clone/);
  const { origin, clone } = setup();
  fs.rmSync(origin, { recursive: true, force: true });
  assert.throws(() => update(clone), /git fetch failed/);
});
