'use strict';
// Offline benchmark: runs real commands of public projects with and without ktk and compares the results.
// Usage (Windows, cmd.exe): node bench/run.js [--repo <name>] [--ktk <path of ktk.js>] [--mode filter|mask-only] [--work <folder>] [--out <folder>]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const repos = require('./cases');
const { createMasker } = require('../src/mask');

const masker = createMasker({ env: {}, cwd: os.tmpdir(), dataDir: path.join(os.tmpdir(), 'none') });

const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const KTK = path.resolve(option('ktk', path.join(__dirname, '..', 'bin', 'ktk.js')));
const MODE = option('mode', 'filter');
const ONLY = option('repo', '');
const WORK = path.resolve(option('work', path.join(os.tmpdir(), 'ktk-bench')));
const OUT = path.resolve(option('out', path.join(WORK, 'results')));
const NOISE = /(^|[\\/])(node_modules|\.git|target|build|dist|\.gradle|\.angular|__pycache__|\.venv)[\\/]/;

const shell = (command, cwd, env) => {
  // Written to a file and not to a pipe: the Gradle daemon would keep a pipe open. 2>&1 keeps the order of both streams.
  const file = path.join(OUT, 'output.tmp');
  const out = fs.openSync(file, 'w');
  const start = process.hrtime.bigint();
  const res = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], {
    cwd, env, stdio: ['ignore', out, out], windowsVerbatimArguments: true, windowsHide: true, timeout: 10 * 60 * 1000,
  });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  fs.closeSync(out);
  const text = fs.readFileSync(file, 'utf8');
  if (res.error) throw new Error(`${command}: ${res.error.code}\n${text.slice(-500)}`);
  return { code: res.status, text, ms };
};
const plain = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n/g, '\n').replace(/[^\n]*\r/g, '');
const squash = (s) => s.replace(/\s+/g, '');
const tokens = (s) => Math.round(s.length / 4);

function checkout(repo) {
  const dir = path.join(WORK, repo.name);
  const git = (...args) => { const r = spawnSync('git', ['-c', 'core.longpaths=true', ...args], { cwd: dir, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); };
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.mkdirSync(dir, { recursive: true });
    git('init', '-q'); git('config', 'core.autocrlf', 'false');
    git('fetch', '-q', '--depth', '1', repo.url, repo.sha);
    git('checkout', '-q', 'FETCH_HEAD');
  }
  return { dir, reset: () => git('checkout', '-q', '--', '.') };
}

// Failed tests of the XML reports: an answer key that does not depend on ktk.
function failedTests(folder) {
  let names;
  try { names = fs.readdirSync(folder).filter((n) => n.endsWith('.xml')); } catch { return []; }
  const failed = [];
  for (const n of names) {
    const xml = fs.readFileSync(path.join(folder, n), 'utf8');
    for (const m of xml.matchAll(/<testcase ([^>]*[^/])>([\s\S]*?)<\/testcase>/g)) {
      if (/<(failure|error)[ >]/.test(m[2])) failed.push(/\bname="([^"(\[]+)/.exec(m[1])[1]);
    }
  }
  return [...new Set(failed)];
}

// Lines of the original output that have to be present.
function requiredLines(kind, text) {
  const lines = plain(text).split('\n').filter((l) => l.trim());
  if (kind === 'source') return lines;
  const useful = lines.filter((l) => !NOISE.test(l));
  if (kind === 'paths') return useful.map((l) => l.split(/[\\/]/).pop());
  return useful.map((l) => l.replace(/^.+?:\d+:/, ''));
}

// Follows the "ktk show" and "ktk cat" commands in the output, as an agent would.
function recover(text, cwd, env) {
  let all = '';
  let steps = 0;
  const queue = [...text.matchAll(/ktk (show \w{4}(?: raw)?|cat (?:"[^"]+"|\S+))(?: (\d+-\d+))?[\];]/g)].map((m) => `ktk ${m[1]}${m[2] ? ` ${m[2]}` : ''}`);
  for (const m of text.matchAll(/ktk show (\w{4}) <from>-<to>/g)) queue.push(`ktk show ${m[1]}`);
  while (queue.length && steps < 400) {
    const res = shell(queue.shift(), cwd, env);
    steps++;
    all += res.text;
    const next = /; next: (ktk [^\]]+)\]/.exec(res.text);
    if (next) queue.push(next[1]);
  }
  return { all, steps };
}

function runCase(repo, c, dir, env, reset) {
  const reports = c.junit && path.join(dir, c.junit);
  const prepare = () => {
    reset();
    for (const [file, content] of c.create || []) fs.writeFileSync(path.join(dir, file), content);
    for (const [file, from, to] of c.edits || []) {
      const full = path.join(dir, file);
      const text = fs.readFileSync(full, 'utf8');
      if (!text.includes(from)) throw new Error(`edit does not apply: ${file}: ${from}`);
      fs.writeFileSync(full, text.replace(from, () => to));
    }
    if (reports) fs.rmSync(reports, { recursive: true, force: true });
  };
  prepare();
  const original = shell(c.run, dir, env);
  const failed = reports ? failedTests(reports) : [];

  const hook = spawnSync(process.execPath, [KTK, 'hook'], { cwd: dir, env, encoding: 'utf8', input: JSON.stringify({ tool_name: 'execute_bash', tool_input: { command: c.run } }) });
  const command = hook.stdout ? JSON.parse(hook.stdout).hookSpecificOutput.updatedInput.command : null;
  if (!command) throw new Error(`the hook did not rewrite: ${c.run}`);
  prepare(); // both runs start from the same files
  const short = shell(command, dir, env);

  const before = plain(original.text);
  const found = (text, fact) => (fact instanceof RegExp ? fact.test(text) : text.includes(fact));
  const facts = [...(c.facts || []), ...failed];
  const valid = facts.filter((f) => found(before, f));
  // Source code can contain "password = ...". Masking such a line is intended, so it is counted, not required.
  const all = c.complete ? requiredLines(c.complete, original.text) : [];
  const required = all.filter((l) => masker.mask(l) === l);
  const present = (text) => { const s = squash(text); return required.filter((l) => !s.includes(squash(l))); };
  let missing = valid.filter((f) => !found(short.text, f));
  let lines = present(short.text);
  const direct = { facts: missing.map(String), lines: lines.length };
  let steps = 0;
  if (missing.length || lines.length) {
    const more = recover(short.text, dir, env);
    steps = more.steps;
    missing = missing.filter((f) => !found(more.all, f));
    lines = present(`${short.text}\n${more.all}`);
  }
  const leaked = (c.hidden || []).filter((h) => h.test(short.text));
  const safeName = `${repo.name}-${c.name}`.replace(/\W+/g, '-');
  fs.writeFileSync(path.join(OUT, `${safeName}.raw.txt`), before);
  fs.writeFileSync(path.join(OUT, `${safeName}.ktk.txt`), short.text);
  if (process.argv.includes('--print') && !c.complete) {
    const cut = (text, n) => text.split('\n').slice(0, n).map((l) => l.slice(0, 220)).join('\n');
    const at = before.search(/^.*(<<< |FAILED|ERROR)/m);
    process.stdout.write(`::group::${c.name}: ktk output\n${cut(plain(short.text), 260)}\n::endgroup::\n::group::${c.name}: original output from the first error\n${cut(before.slice(Math.max(0, at)), 70)}\n::endgroup::\n`);
  }
  return {
    repo: repo.name, name: c.name, command: c.run, exit: [original.code, short.code],
    tokens: [tokens(before), tokens(short.text)], ms: [Math.round(original.ms), Math.round(short.ms)],
    facts: valid.length, notInOriginal: facts.filter((f) => !valid.includes(f)).map(String), failedTests: failed.length,
    required: required.length, maskedLines: all.length - required.length, afterFirstOutput: direct, lost: { facts: missing.map(String), lines: lines.length }, steps, leaked: leaked.map(String),
  };
}

function overhead(env) {
  const time = (command) => { const all = []; for (let i = 0; i < 9; i++) all.push(shell(command, __dirname, env).ms); return all.sort((a, b) => a - b)[4]; };
  return { git: Math.round(time('git --version')), ktkGit: Math.round(time('ktk git branch -a')), rawGit: Math.round(time('git branch -a')) };
}

const wrong = (r) => {
  const list = [];
  if (r.error) return [r.error];
  if (r.exit[0] !== r.exit[1]) list.push(`exit code ${r.exit[0]} became ${r.exit[1]}`);
  if (r.lost.facts.length) list.push(`lost facts ${r.lost.facts.join(' ')}`);
  if (r.lost.lines) list.push(`lost ${r.lost.lines} lines`);
  if (r.leaked.length) list.push(`not masked ${r.leaked.join(' ')}`);
  return list;
};

function report(results, speed) {
  const ok = results.filter((r) => !r.error);
  const sum = (i) => ok.reduce((n, r) => n + r.tokens[i], 0);
  const sorted = ok.filter((r) => r.tokens[0]).map((r) => 1 - r.tokens[1] / r.tokens[0]).sort((a, b) => a - b);
  const direct = ok.filter((r) => !r.afterFirstOutput.facts.length && !r.afterFirstOutput.lines).length;
  const pct = (n) => `${Math.round(n * 100)}%`;
  return [
    `# ktk ${require(path.join(path.dirname(KTK), '..', 'package.json')).version}, mode ${MODE}`, '',
    `| Measure | Result |`, `|---|---|`,
    `| Cases | ${results.length} |`,
    `| Cases without a defect | ${results.filter((r) => !wrong(r).length).length} |`,
    `| Everything needed is in the first output | ${direct} |`,
    `| Tokens before and after (characters / 4) | ${sum(0)} -> ${sum(1)} |`,
    `| Median reduction per case | ${sorted.length ? pct(sorted[Math.floor(sorted.length / 2)]) : '-'} |`,
    `| Added time per command | ${speed.ktkGit - speed.rawGit} ms |`, '',
    '| Project | Case | Exit | Tokens | Change | Facts | Lines needed | Extra calls | Defects |', '|---|---|---|---|---|---|---|---|---|',
    ...results.map((r) => (r.error ? `| ${r.repo} | ${r.name} | | | | | | | ${r.error} |`
      : `| ${r.repo} | ${r.name} | ${r.exit.join('/')} | ${r.tokens.join(' -> ')} | ${r.tokens[0] ? pct(r.tokens[1] / r.tokens[0] - 1) : '-'} | ${r.facts - r.afterFirstOutput.facts.length}/${r.facts} | ${r.required ? `${r.required - r.afterFirstOutput.lines}/${r.required}` : '-'} | ${r.steps} | ${wrong(r).join('; ').replace(/\|/g, '\\|') || '-'} |`)),
    '', ...results.filter((r) => r.notInOriginal && r.notInOriginal.length).map((r) => `Not in the original output of "${r.repo}: ${r.name}": ${r.notInOriginal.join(' ')}`), '',
  ].join('\n');
}

function main() {
  if (process.platform !== 'win32') throw new Error('the benchmark needs Windows and cmd.exe');
  fs.mkdirSync(OUT, { recursive: true });
  const bin = path.join(WORK, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'ktk.cmd'), `@node "${KTK}" %*\r\n`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-bench-data-'));
  if (MODE !== 'filter') fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ mode: MODE }));
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
  const envFor = (extra) => ({ ...process.env, KTK_HOME: data, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8', [pathKey]: [...extra, bin, process.env[pathKey]].join(';') });
  const results = [];
  for (const repo of repos.filter((r) => !ONLY || r.name === ONLY)) {
    const { dir, reset } = checkout(repo);
    const env = envFor((repo.path || []).map((p) => path.join(dir, p)));
    const marker = path.join(dir, '.git', 'bench-ready');
    process.stdout.write(`${repo.name}: setup\n`);
    if (!fs.existsSync(marker)) {
      for (const command of repo.setup) {
        const res = shell(command, dir, env);
        if (res.code !== 0) throw new Error(`setup failed: ${command}\n${plain(res.text).slice(-3000)}`);
      }
      fs.writeFileSync(marker, '');
    }
    for (const c of repo.cases) {
      let r;
      try { r = runCase(repo, c, dir, env, reset); } catch (e) { r = { repo: repo.name, name: c.name, error: e.message }; }
      for (const [file] of c.create || []) fs.rmSync(path.join(dir, file), { force: true });
      results.push(r);
      process.stdout.write(`${wrong(r).length ? 'DEFECT' : 'ok    '} ${repo.name}: ${c.name}${r.tokens ? ` ${r.tokens.join(' -> ')}` : ''} ${wrong(r).join('; ')}\n`);
    }
    reset();
  }
  const text = report(results, overhead(envFor([])));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  fs.writeFileSync(path.join(OUT, 'report.md'), text);
  process.stdout.write(`\n${text}\n`);
  process.exitCode = results.some((r) => wrong(r).length) ? 1 : 0;
}
main();
