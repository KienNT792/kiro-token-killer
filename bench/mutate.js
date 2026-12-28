'use strict';
// Finds places for realistic faults in a repository. No file is changed here.
const path = require('path').posix;

// Tests with these words need a Spring context, a database, a broker, a container or the network.
const NEEDS_MORE = /@(SpringBootTest|DataJpaTest|JdbcTest|DataJdbcTest|DataMongoTest|DataRedisTest|WebFluxTest|Testcontainers|EmbeddedKafka|EnableEmbeddedKafka|ContextConfiguration|SpringJUnitConfig|QuarkusTest|MicronautTest|Sql)\b|SpringRunner|SpringJUnit4ClassRunner|SpringExtension|SpringApplication\.run|DriverManager|GenericContainer|env\.local/;
// A fault in a loop could make the test run forever.
const SKIP = /^\s*(\/\/|\*|\/\*|import\b|package\b|@|#)|\b(while|for|do|break|continue|log|logger|LOG|LOGGER|console)\b|=>|->|\bcase\b/;

const swap = (from, to) => (line) => (line.split(from).length === 2 ? line.replace(from, () => to) : null);
const code = (change) => (line) => (/["'`]/.test(line) ? null : change(line));
const condition = (change) => (line) => (/\b(if|return)\b|\?|&&|\|\|/.test(line) && !/<\w[\w<>, ?]*>/.test(line) ? change(line) : null);
const KINDS = [
  ['comparison', condition(swap(' >= ', ' > '))], ['comparison', condition(swap(' <= ', ' < '))],
  ['comparison', condition(swap(' > ', ' >= '))], ['comparison', condition(swap(' < ', ' <= '))],
  ['equality', condition(swap(' === ', ' !== '))], ['equality', condition(swap(' !== ', ' === '))],
  ['equality', condition(swap(' == ', ' != '))], ['equality', condition(swap(' != ', ' == '))],
  ['logic', condition(swap(' && ', ' || '))], ['logic', condition(swap(' || ', ' && '))],
  ['negation', (l) => { const m = /\bif \((?!!)([\w.]+\([\w., ]*\))\)/.exec(l); return m ? l.replace(m[0], () => `if (!${m[1]})`) : null; }],
  ['negation', (l) => (/\bif \(![\w.]+\([\w., ]*\)\)/.test(l) ? l.replace('if (!', 'if (') : null)],
  ['result', swap('return true;', 'return false;')], ['result', swap('return false;', 'return true;')],
  ['constant', (l) => { const m = /^(.*\b(?:final|const|readonly)\b[^=]*= )(\d{1,6})([lL]?;.*)$/.exec(l); return m ? `${m[1]}${Number(m[2]) + 1}${m[3]}` : null; }],
  ['calculation', code(swap(' + ', ' - '))], ['calculation', code(swap(' - ', ' + '))], ['calculation', code(swap(' * ', ' + '))],
  ['calculation', swap('Math.max(', 'Math.min(')], ['calculation', swap('Math.min(', 'Math.max(')],
  ['order', swap('.multiply(', '.add(')], ['order', swap('.subtract(', '.add(')],
  ['result', (l) => (/^\s*return (?!(?:null|undefined|this|true|false|\d+)\b)[\w.]+(\(.*\))?;\s*$/.test(l) ? l.replace(/return .*;/, 'return null;') : null)],
];

// Lines inside a block comment must not be changed.
function codeLines(lines) {
  let comment = false;
  return lines.map((l) => {
    const inside = comment;
    if (/\/\*/.test(l) && !/\*\//.test(l.slice(l.lastIndexOf('/*')))) comment = true;
    else if (/\*\//.test(l)) comment = false;
    return !inside && !SKIP.test(l) && l.trim() !== '';
  });
}

// Returns [{ kind, from, to }]. "from" occurs exactly once in the text; lines above are added when necessary.
function mutations(source) {
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const usable = codeLines(lines);
  const found = [];
  lines.forEach((line, i) => {
    if (!usable[i]) return;
    for (const [kind, change] of KINDS) {
      const to = change(line);
      if (to === null || to === line) continue;
      for (let start = i; start >= Math.max(0, i - 3); start--) {
        const above = lines.slice(start, i).map((l) => `${l}\n`).join('');
        const from = above + line;
        if (text.split(from).length === 2) { found.push({ kind, from, to: above + to }); break; }
      }
    }
  });
  return found;
}

// One mutation of each kind first, so that the tasks differ.
function varied(list, used = []) {
  const count = (kind) => used.filter((k) => k === kind).length;
  const rank = new Map();
  return list.map((m) => { const n = rank.get(m.kind) || 0; rank.set(m.kind, n + 1); return { m, n: n + count(m.kind) }; })
    .sort((a, b) => a.n - b.n || (a.m.kind === 'result') - (b.m.kind === 'result')).map((x) => x.m);
}

// A misspelled name, found by the compiler.
function compileFault(source) {
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const usable = codeLines(lines);
  // A field first, otherwise a called method, because many classes do not write "this.".
  for (const pattern of [/^(\s*(?:return |this\.\w+ = ).*\bthis\.)([a-z]\w{3,})(.*)$/, /^([^"'`]*\b[a-z]\w*\.)([a-z]\w{4,})(\([^"'`]*;\s*)$/]) {
    for (let i = 0; i < lines.length; i++) {
      const m = usable[i] && pattern.exec(lines[i]);
      if (!m || text.split(lines[i]).length !== 2) continue;
      const wrong = m[2].slice(0, -2) + m[2].slice(-1) + m[2].slice(-2, -1);
      if (wrong !== m[2]) return { kind: 'compile error', from: lines[i], to: m[1] + wrong + m[3] };
    }
  }
  return null;
}

// Pairs "src/test/java/com/acme/ATest.java" with "src/main/java/com/acme/A.java".
function javaPairs(files, read, build) {
  const all = new Set(files);
  const seen = new Map();
  const pairs = [];
  for (const test of files) {
    const m = /^(?:(.*)\/)?src\/test\/java\/(.*\/)?(\w+?)(Tests?|TestCase)\.java$/.exec(test);
    if (!m) continue;
    const name = m[3] + m[4];
    seen.set(name, (seen.get(name) || 0) + 1);
    const module = m[1] || '';
    const main = path.join(module, 'src/main/java', m[2] || '', `${m[3]}.java`);
    if (!all.has(main)) continue;
    const text = read(test);
    if (NEEDS_MORE.test(text) || /\bclass \w+(<.*>)? extends /.test(text) || /^@(Disabled|Ignore)\b/m.test(text) || !/@Test\b|@ParameterizedTest\b/.test(text)) continue;
    const check = build === 'maven'
      ? `mvn test ${module ? `-pl ${module} -am -DfailIfNoTests=false -Dsurefire.failIfNoSpecifiedTests=false ` : ''}-Dtest=${name}`
      : `gradlew ${module ? `:${module.replace(/\//g, ':')}:` : ''}test --tests *${name}`;
    pairs.push({ main, test, name, check });
  }
  return pairs.filter((p) => seen.get(p.name) === 1); // -Dtest finds every class with this name
}

// Test runner of an Angular workspace: returns a function from spec file to command.
function angularCheck(workspace, pkg, hasJestConfig) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (hasJestConfig || pkg.jest) return (spec) => `npx jest ${spec}`;
  const projects = Object.entries(workspace.projects || {}).map(([name, p]) => {
    const target = (p.architect || p.targets || {}).test;
    return { name, root: `${(p.sourceRoot || p.root || '').replace(/\/?$/, '/')}`.replace(/^\//, ''), builder: target && target.builder, options: (target && target.options) || {} };
  }).filter((p) => p.builder);
  return (spec) => {
    const own = projects.filter((p) => spec.startsWith(p.root)).sort((a, b) => b.root.length - a.root.length)[0];
    if (!own) return null;
    const name = projects.length > 1 ? `${own.name} ` : '';
    if (/jest/.test(own.builder)) return `npx ng test ${name}--test-path-pattern=${spec}`;
    const karma = /:karma$/.test(own.builder) || own.options.runner === 'karma' || (own.options.runner === undefined && Boolean(deps.karma) && !deps.vitest);
    return `npx ng test ${name}--watch=false ${karma ? '--browsers=ChromeHeadless ' : ''}--include=${spec}`;
  };
}

function angularPairs(files, read, checkOf) {
  const all = new Set(files);
  return files.filter((f) => /\.spec\.ts$/.test(f) && !/\s/.test(f)).map((test) => {
    const main = test.replace(/\.spec\.ts$/, '.ts');
    const check = all.has(main) && !/\b(xdescribe|fdescribe|describe\.skip)\b/.test(read(test)) && checkOf(test);
    return check ? { main, test, name: path.basename(main, '.ts'), check } : null;
  }).filter(Boolean);
}

module.exports = { mutations, varied, compileFault, javaPairs, angularPairs, angularCheck };
