'use strict';
const fs = require('fs');
const path = require('path');
const { isFile, subdirs, which } = require('./context');

const POM_PATTERNS = ['maven\\.compiler\\.release', 'java\\.version', 'maven\\.compiler\\.source', 'release', 'source']
  .map((tag) => new RegExp(`<${tag}>\\s*([\\d.]+)\\s*</`));
const GRADLE_PATTERNS = [
  /JavaLanguageVersion\.of\(\s*(\d+)/,
  /sourceCompatibility\s*=?\s*(?:JavaVersion\.VERSION_)?['"]?(\d+(?:[._]\d+)?)/,
];
const JDK_VENDOR_DIRS = ['Java', 'Eclipse Adoptium', 'Amazon Corretto', 'Microsoft', 'Zulu', 'BellSoft'];

// "1.8" -> 8, "1_8" -> 8, "17.0.2" -> 17, "abc" -> null
function majorVersion(value) {
  const m = /^(?:1[._])?(\d+)/.exec(String(value).trim());
  return m ? Number(m[1]) : null;
}

function versionIn(pom, gradle) {
  for (const [text, patterns] of [[pom, POM_PATTERNS], [gradle, GRADLE_PATTERNS]]) {
    for (const re of patterns) {
      const m = re.exec(text);
      if (m) return majorVersion(m[1]);
    }
  }
  return null;
}

function requiredJava(cwd) {
  const read = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  let dir = cwd;
  for (let level = 0; level < 4; level++) {
    const found = versionIn(read(dir, 'pom.xml'), `${read(dir, 'build.gradle')}\n${read(dir, 'build.gradle.kts')}`);
    if (found) return found;
    const parent = path.dirname(dir);
    if (parent === dir || fs.existsSync(path.join(dir, '.git'))) return null;
    dir = parent;
  }
  return null;
}

function jdkVersion(home) {
  if (!isFile(path.join(home, 'bin', 'javac.exe'))) return null;
  try {
    const m = /JAVA_VERSION="([^"]+)"/.exec(fs.readFileSync(path.join(home, 'release'), 'utf8'));
    return m ? majorVersion(m[1]) : null;
  } catch { return null; }
}

function findJdks(ctx, cfg) {
  const found = {};
  for (const [key, home] of Object.entries(cfg.jdks)) {
    if (isFile(path.join(home, 'bin', 'javac.exe'))) found[majorVersion(key)] = home;
  }
  const roots = [path.join(ctx.home, '.jdks')];
  if (ctx.env.ProgramFiles) roots.push(...JDK_VENDOR_DIRS.map((v) => path.join(ctx.env.ProgramFiles, v)));
  for (const home of roots.flatMap(subdirs)) {
    const v = jdkVersion(home);
    if (v && !found[v]) found[v] = home;
  }
  return found;
}

function javaEnv(ctx, cfg, tool) {
  const wanted = cfg.java || requiredJava(ctx.cwd);
  const current = ctx.env.JAVA_HOME;
  if (!wanted) return {};
  if (tool === 'gradle' && current && !cfg.java) return {};
  if (current && jdkVersion(current) === wanted) return {};
  const home = findJdks(ctx, cfg)[wanted];
  return home ? { JAVA_HOME: home } : {};
}

// Older JDKs print with the Windows code page, which breaks Vietnamese text.
// These options change only the console encoding, not how source files are read.
const UTF8_CONSOLE = '-Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Dsun.stdout.encoding=UTF-8 -Dsun.stderr.encoding=UTF-8';

function buildEnv(ctx, cfg, tool) {
  const key = tool === 'maven' ? 'MAVEN_OPTS' : 'GRADLE_OPTS';
  return { ...javaEnv(ctx, cfg, tool), [key]: `${UTF8_CONSOLE} ${ctx.env[key] || ''}`.trim() };
}

function ideaDirs(ctx) {
  const { ProgramFiles, LOCALAPPDATA } = ctx.env;
  const roots = [
    ProgramFiles && path.join(ProgramFiles, 'JetBrains'),
    LOCALAPPDATA && path.join(LOCALAPPDATA, 'Programs'),
  ].filter(Boolean);
  const dirs = roots.flatMap(subdirs).filter((d) => /idea/i.test(path.basename(d)));
  if (LOCALAPPDATA) {
    const apps = subdirs(path.join(LOCALAPPDATA, 'JetBrains', 'Toolbox', 'apps')).filter((d) => /idea/i.test(path.basename(d)));
    dirs.push(...apps.flatMap(subdirs).flatMap(subdirs));
  }
  return dirs;
}

function findMaven(ctx, cfg) {
  const at = (home) => path.join(home, 'bin', 'mvn.cmd');
  if (cfg.maven.home) {
    if (!isFile(at(cfg.maven.home))) throw new Error(`maven.home in config.json has no bin\\mvn.cmd: ${cfg.maven.home}`);
    return { exe: at(cfg.maven.home), source: 'config' };
  }
  for (const dir of ideaDirs(ctx)) {
    const home = path.join(dir, 'plugins', 'maven', 'lib', 'maven3');
    if (isFile(at(home))) return { exe: at(home), source: 'IntelliJ' };
  }
  if (ctx.env.MAVEN_HOME && isFile(at(ctx.env.MAVEN_HOME))) return { exe: at(ctx.env.MAVEN_HOME), source: 'MAVEN_HOME' };
  const onPath = which(ctx, 'mvn');
  return onPath ? { exe: onPath, source: 'PATH' } : null;
}

module.exports = { majorVersion, versionIn, requiredJava, jdkVersion, findJdks, javaEnv, buildEnv, findMaven };
