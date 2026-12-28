'use strict';
// Used by the workflow on Windows: runs "ab.js auto" for a Java 8 project with modules and for an Angular project.
// A stand-in for Kiro and the typed answers replace the person. It repairs the first task with the original file.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'auto-'));
const java = path.join(base, 'my order service');
const angular = path.join(base, 'shop-ui');
const root = path.join(base, 'ab');
const home = path.join(base, 'home');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { cwd, encoding: 'utf8' });
const write = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };

const pom = (inside) => `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>${inside}</project>`;
const cls = (name, body) => `package com.acme;\r\n\r\npublic class ${name} {\r\n${body.map((l) => `    ${l}`).join('\r\n')}\r\n}\r\n`;
const junit = (name, body) => `package com.acme;\n\nimport static org.junit.Assert.*;\nimport org.junit.Test;\n\npublic class ${name} {\n    @Test\n    public void works() {\n        assertTrue(System.getProperty("java.version").startsWith("1.8"));\n${body.map((l) => `        ${l}\n`).join('')}    }\n}\n`;
write(java, {
  '.gitignore': 'target/\nenv.local\n',
  'pom.xml': pom('<groupId>com.acme</groupId><artifactId>order</artifactId><version>1</version><packaging>pom</packaging><modules><module>core</module><module>api</module></modules><properties><java.version>1.8</java.version><maven.compiler.source>1.8</maven.compiler.source><maven.compiler.target>1.8</maven.compiler.target><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties><dependencies><dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency></dependencies>'),
  'core/pom.xml': pom('<parent><groupId>com.acme</groupId><artifactId>order</artifactId><version>1</version></parent><artifactId>core</artifactId>'),
  'api/pom.xml': pom('<parent><groupId>com.acme</groupId><artifactId>order</artifactId><version>1</version></parent><artifactId>api</artifactId><dependencies><dependency><groupId>com.acme</groupId><artifactId>core</artifactId><version>1</version></dependency></dependencies>'),
  'core/src/main/java/com/acme/Limit.java': cls('Limit', ['private static final int MAX = 30;', '// Giới hạn đơn hàng', 'public boolean exceeded(int n) {', '    return n > MAX;', '}']),
  'core/src/test/java/com/acme/LimitTest.java': junit('LimitTest', ['assertFalse(new Limit().exceeded(30));', 'assertTrue(new Limit().exceeded(31));']),
  'api/src/main/java/com/acme/Discount.java': cls('Discount', ['private final Limit limit = new Limit();', 'private int rate = 5;', 'public int getRate() {', '    return this.rate;', '}', 'public int of(int n, boolean vip) {', '    if (vip && limit.exceeded(n)) {', '        return n - 10;', '    }', '    return n;', '}']),
  'api/src/test/java/com/acme/DiscountTest.java': junit('DiscountTest', ['assertEquals(30, new Discount().of(40, true));', 'assertEquals(40, new Discount().of(40, false));']),
  'api/src/main/java/com/acme/Weak.java': cls('Weak', ['public int two(int a) {', '    return a + 1;', '}']),
  'api/src/test/java/com/acme/WeakTest.java': junit('WeakTest', ['new Weak().two(1);']),
  'api/src/main/java/com/acme/Broken.java': cls('Broken', ['public int two(int a) {', '    return a + 1;', '}']),
  'api/src/test/java/com/acme/BrokenTest.java': junit('BrokenTest', ['assertEquals(9, new Broken().two(1));']),
});
git(java, 'init', '-q', '-b', 'master');
git(java, 'config', 'core.autocrlf', 'true');
git(java, 'add', '-A');
git(java, 'commit', '-q', '-m', 'first');
git(java, 'checkout', '-q', '-b', 'feature/order-12');
write(java, { 'core/README.md': 'on the branch\n' });
git(java, 'add', '-A');
git(java, 'commit', '-q', '-m', 'second');
write(java, { 'env.local': 'DB_PASSWORD=not-a-real-one\n', 'notes.txt': 'not committed\n' });
execFileSync('git', ['clone', '-q', '--depth', '1', 'https://github.com/spring-petclinic/spring-petclinic-angular', angular]);

// The hook of Kiro is missing here, so the stand-in records one use of ktk itself.
write(home, { 'config.json': JSON.stringify({ jdks: { 8: process.env.JAVA_HOME_8_X64 } }) });
write(base, { 'local/Programs/Kiro/bin/kiro.cmd': `@echo %2>> "${path.join(base, 'opened.txt')}"\r\n@cd /d %2\r\n@node "${path.join(__dirname, '..', 'bin', 'ktk.js')}" git status >nul\r\n@exit /b 0\r\n` });

const env = { ...process.env, KTK_AB: root, KTK_HOME: home, LOCALAPPDATA: path.join(base, 'local') };
function auto(args, answer) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'ab.js'), 'auto', ...args], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    let seen = 0;
    child.stdout.on('data', (d) => {
      process.stdout.write(d);
      out += d;
      const question = out.slice(seen);
      if (!/: $/.test(question)) return;
      const reply = answer(question);
      if (reply === null) return;
      seen = out.length;
      process.stdout.write(`<${reply}>\n`);
      child.stdin.write(`${reply}\n`);
    });
    child.on('close', (code) => resolve({ code, out }));
  });
}

(async () => {
  let runs = 0;
  const first = await auto([], (q) => {
    if (/Java repository/.test(q)) return `"${java}"`;
    if (/Angular repository/.test(q)) return angular;
    if (/Continue\?|continue\?/.test(q)) return 'y';
    if (!/Est\. Credits Used/.test(q)) return null;
    runs++;
    if (runs === 1) { // repair the fault as Kiro would
      const { id, dir } = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8'));
      const task = JSON.parse(fs.readFileSync(path.join(root, 'tasks.json'), 'utf8')).find((t) => t.id === id);
      assert.match(git(dir, 'log', '--oneline'), /^\w+ Initial commit\n$/);
      assert.strictEqual(git(dir, 'status', '--porcelain'), '');
      assert.strictEqual(git(dir, 'remote'), '');
      for (const f of ['env.local', 'notes.txt']) assert.ok(!fs.existsSync(path.join(dir, f)), f);
      assert.ok(fs.existsSync(path.join(dir, 'core', 'README.md')), 'the current branch is used');
      const file = task.edits[0].file;
      fs.copyFileSync(path.join(java, file), path.join(dir, file));
    }
    return runs === 3 ? 'q' : ['1,5', '2'][runs - 1];
  });
  assert.strictEqual(first.code, 0);
  assert.match(first.out, /branch feature\/order-12, commit \w+, 1 uncommitted files are left out/);
  assert.match(first.out, /skipped BrokenTest: its test does not pass now/);
  assert.match(first.out, /The first 2 runs used 3\.50 credits/);
  const tasks = JSON.parse(fs.readFileSync(path.join(root, 'tasks.json'), 'utf8'));
  process.stdout.write(`${JSON.stringify(tasks, null, 1)}\n`);
  assert.ok(tasks.filter((t) => t.id.startsWith('java')).length >= 3, 'Java tasks');
  assert.strictEqual(tasks.filter((t) => t.id.startsWith('angular')).length, 5, 'Angular tasks');
  assert.ok(!tasks.some((t) => /Weak|Broken/.test(t.check)));
  assert.ok(tasks.some((t) => /^npx ng test/.test(t.check)), 'an Angular task with a test');
  assert.ok(tasks.some((t) => t.check === 'npm run build'), 'an Angular task with the build');
  const results = fs.readFileSync(path.join(root, 'results.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(results.map((r) => [r.credits, r.success, r.ktkRuns]), [[1.5, true, 1], [2, false, 1]]);
  assert.deepStrictEqual(results.map((r) => r.ktkMode), [['filter'], ['mask-only']]);
  assert.strictEqual(fs.readFileSync(path.join(base, 'opened.txt'), 'utf8').trim().split('\n').length, 3);
  // Started again without paths: continues with the third run.
  const second = await auto([], (q) => (/Est\. Credits Used/.test(q) ? 'q' : null));
  assert.strictEqual(second.code, 0);
  assert.match(second.out, /=== Run 3 of \d+/);
  assert.strictEqual(git(java, 'status', '--porcelain').trim(), '?? notes.txt');
  assert.strictEqual(git(java, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feature/order-12');
  assert.strictEqual(git(angular, 'status', '--porcelain'), '');
  process.stdout.write('\nall checks passed\n');
})().catch((e) => { process.stderr.write(`${e.stack}\n`); process.exitCode = 1; });
