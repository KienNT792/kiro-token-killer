'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vectors = require('./vectors.json');
const { createMasker, LineMasker, notice, withNotice } = require('../src/mask');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
const context = (env = {}) => ({ env, cwd: tmp(), dataDir: tmp() });

const { mask } = createMasker(context({ DB_PASSWORD: 'Zx9!demoPass' }));
for (const v of vectors.mask) test(`mask ${JSON.stringify(v.in)}`, () => assert.strictEqual(mask(v.in), v.out));

test('masking twice changes nothing', () => {
  for (const v of vectors.mask) assert.strictEqual(mask(v.out), v.out);
});

test('values from .env files are masked everywhere', () => {
  const ctx = context();
  fs.writeFileSync(path.join(ctx.cwd, '.env.local'), 'export API_KEY="k-77-demo"\nMODE=production\n');
  assert.strictEqual(createMasker(ctx).mask('call k-77-demo in production'), 'call [MASKED:secret] in production');
});

test('the notice counts each type', () => {
  assert.strictEqual(withNotice(mask('phone=0901234567 pwd=a1 password=b2')), 'phone=[MASKED:phone] pwd=[MASKED:password] password=[MASKED:password]\n[ktk: masked phone x1, password x2]');
  assert.strictEqual(withNotice('clean'), 'clean');
});

test('company rules add names and patterns', () => {
  const ctx = context();
  fs.writeFileSync(path.join(ctx.dataDir, 'masking.json'), JSON.stringify({ keys: { internal: ['ref code'] }, patterns: [{ type: 'employee', regex: 'EMP\\d{5}' }] }));
  const masker = createMasker(ctx);
  assert.strictEqual(masker.mask('EMP12345 refCode=77x password=a1'), '[MASKED:employee] refCode=[MASKED:internal] password=[MASKED:password]');
  assert.strictEqual(masker.ruleCount, 2);
});

test('invalid company rules throw', () => {
  for (const text of ['{bad', '{"keys":{"x":"y"}}', '{"patterns":[{"type":"x","regex":"("}]}', '{"patterns":[{"type":"x","regex":"a*"}]}', '{"patterns":[{"type":"x"}]}', '{"patterns":[{"regex":"a"}]}']) {
    const ctx = context();
    fs.writeFileSync(path.join(ctx.dataDir, 'masking.json'), text);
    assert.throws(() => createMasker(ctx), /masking\.json/, text);
  }
});

test('a stream is masked across chunks', () => {
  const counts = new Map();
  let out = '';
  const live = new LineMasker({ mask }, (t) => { out += t; }, counts);
  const text = Buffer.from('mật khẩu: abc\n-----BEGIN PRIVATE KEY-----\nAAAA\nBBBB\n-----END PRIVATE KEY-----\nphone=0901234567');
  for (const byte of text) live.add(Buffer.from([byte]));
  live.end();
  assert.strictEqual(out, 'mật khẩu: [MASKED:password]\n[MASKED:secret]\nphone=[MASKED:phone]');
  assert.strictEqual(notice(counts), '[ktk: masked password x1, secret x1, phone x1]');
});
