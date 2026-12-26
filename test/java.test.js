'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vectors = require('./vectors.json');
const { createContext } = require('../src/context');
const { majorVersion, versionIn, requiredJava, findJdks, javaEnv, buildEnv, findMaven } = require('../src/java');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-')));
const put = (file, text = '') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

const NO_CONFIG = { java: null, maven: {}, jdks: {} };
const jdk = (home, version) => {
  put(path.join(home, 'bin', 'javac.exe'));
  put(path.join(home, 'release'), `JAVA_VERSION="${version}"`);
  return home;
};

for (const v of vectors.majorVersion) test(`majorVersion ${v.in}`, () => assert.strictEqual(majorVersion(v.in), v.out));
for (const v of vectors.javaVersion) {
  test(`versionIn ${v.pom}${v.gradle}`, () => assert.strictEqual(versionIn(v.pom, v.gradle), v.out));
}

test('JDK selection', () => {
  const ctx = createContext({ env: {}, home: tmp(), cwd: tmp() });
  const older = jdk(path.join(ctx.home, '.jdks', 'temurin-17.0.2'), '17.0.2');
  const newer = jdk(path.join(ctx.home, '.jdks', 'temurin-17.0.10'), '17.0.10');
  put(path.join(ctx.cwd, 'pom.xml'), '<java.version>17</java.version>');
  const module = path.join(ctx.cwd, 'module');
  put(path.join(module, 'pom.xml'), '<project/>');

  assert.deepStrictEqual(findJdks(ctx, NO_CONFIG), { 17: newer });
  assert.strictEqual(requiredJava(module), 17);
  assert.deepStrictEqual(javaEnv(ctx, NO_CONFIG, 'maven'), { JAVA_HOME: newer });
  ctx.env.JAVA_HOME = older;
  assert.deepStrictEqual(javaEnv(ctx, NO_CONFIG, 'maven'), {});
  ctx.env.JAVA_HOME = 'x';
  assert.deepStrictEqual(javaEnv(ctx, NO_CONFIG, 'gradle'), {});
  assert.deepStrictEqual(javaEnv(ctx, { ...NO_CONFIG, java: 17 }, 'gradle'), { JAVA_HOME: newer });
});

test('build tools print UTF-8 and keep user options', () => {
  const ctx = createContext({ env: { MAVEN_OPTS: '-Xmx1g' }, home: tmp(), cwd: tmp() });
  assert.match(buildEnv(ctx, NO_CONFIG, 'maven').MAVEN_OPTS, /-Dsun\.stdout\.encoding=UTF-8.* -Xmx1g$/);
  assert.match(buildEnv(ctx, NO_CONFIG, 'gradle').GRADLE_OPTS, /-Dstdout\.encoding=UTF-8/);
});

test('Maven comes from the newest IntelliJ IDEA', () => {
  const root = tmp();
  const idea = (name) => put(path.join(root, 'JetBrains', name, 'plugins', 'maven', 'lib', 'maven3', 'bin', 'mvn.cmd'));
  idea('IntelliJ IDEA 2024.3');
  const newest = idea('IntelliJ IDEA 2025.1');
  const ctx = createContext({ env: { ProgramFiles: root }, home: tmp(), cwd: tmp() });
  assert.deepStrictEqual(findMaven(ctx, NO_CONFIG), { exe: newest, source: 'IntelliJ' });
  assert.throws(() => findMaven(ctx, { ...NO_CONFIG, maven: { home: 'nope' } }));
});
