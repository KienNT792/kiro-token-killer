'use strict';
// A/B measurement in Kiro: the same repair task with ktk in the modes "filter" and "mask-only".
// The credits come from the Kiro window, because no interface reports them.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const repos = require('./cases');
const builtIn = require('./tasks');
const { parseTasks, edit, isTest } = require('./local');
const { createContext } = require('../src/context');
const { readStats } = require('../src/store');
const { countRecovery } = require('../src/report');

const ROOT = process.env.KTK_AB || path.join(os.homedir(), 'ktk-ab');
const RESULTS = path.join(ROOT, 'results.jsonl');
const CURRENT = path.join(ROOT, 'current.json');
const MODES = ['filter', 'mask-only'];
// Tasks of this machine replace the built-in ones, because a comparison must not mix both.
const LOCAL = path.join(ROOT, 'tasks.json');
let tasks = builtIn;
const usage = () => `usage:
  node bench/ab.js auto [repository ...]         create tasks from your repositories and lead through all runs
  node bench/ab.js plan                          order of all runs
  node bench/ab.js start <task> <mode>           prepare a folder and print the prompt
  node bench/ab.js finish <credits>              check the result and store it
  node bench/ab.js report                        compare both modes
  node bench/ab.js verify [task]                 prove that every fault is found by its check
tasks from ${tasks === builtIn ? 'bench/tasks.js' : LOCAL}: ${tasks.map((t) => t.id).join(' ')}
modes: ${MODES.join(' ')}`;

const say = (text) => { process.stdout.write(`${text}\n`); };
const KTK = path.join(__dirname, '..', 'bin', 'ktk.js');
// Maven runs through ktk without shortening, because ktk finds the Maven of IntelliJ and the right JDK.
const viaKtk = (command) => command.replace(/^(mvn|gradlew(?:\.bat)?) /, (m, tool) => `"${process.execPath}" "${KTK}" ${tool === 'mvn' ? 'mvn' : 'gradle'} `);
// Without the question of the Angular CLI about usage data.
const ENV = { ...process.env, KTK_DISABLED: '1', NG_CLI_ANALYTICS: 'false' };
const run = (command, cwd, quiet) => spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${viaKtk(command)}"`], {
  cwd, windowsVerbatimArguments: true, stdio: ['ignore', ...(quiet ? ['ignore', 'ignore'] : ['inherit', 'inherit'])], // a tool must not wait for the keyboard
  timeout: 20 * 60 * 1000, env: ENV,
}).status;
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'core.longpaths=true', '-c', 'core.quotepath=false', '-c', 'core.autocrlf=false', '-c', 'user.name=bench', '-c', 'user.email=bench@example.com', ...args], {
    cwd, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 10 * 60 * 1000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.error ? r.error.message : r.stderr}`);
  return r.stdout.trimEnd(); // a leading space belongs to "git status --porcelain"
};
const dropLast = () => fs.writeFileSync(RESULTS, results().slice(0, -1).map((r) => `${JSON.stringify(r)}\n`).join(''));
const results = () => { try { return fs.readFileSync(RESULTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

// robocopy is much faster than Node with the many small files of node_modules. Its exit codes below 8 mean success.
function copy(from, to) {
  if (process.platform !== 'win32') { fs.cpSync(from, to, { recursive: true }); return; }
  const r = spawnSync('robocopy', [from, to, '/E', '/MT:16', '/R:1', '/W:1', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { encoding: 'utf8' });
  if (r.error || r.status >= 8) throw new Error(`cannot copy ${from}: ${r.error ? r.error.message : r.stdout}`);
}

// Downloads the project with Git, or takes the archive that was downloaded with a browser.
function download(repo, dir) {
  const zip = path.join(ROOT, `${repo.name}-${repo.sha}.zip`);
  if (fs.existsSync(zip)) {
    // The tar of Windows can read zip files, the tar of Git for Windows cannot.
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const r = spawnSync(tar, ['-xf', zip, '--strip-components=1', '-C', dir], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`cannot extract ${zip}: ${r.error ? r.error.message : r.stderr}`);
    // The build of spring-petclinic reads the last commit.
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'Initial commit');
    return;
  }
  try {
    git(dir, 'fetch', '-q', '--depth', '1', repo.url, repo.sha);
  } catch (e) {
    throw new Error(`${e.message.trim()}\n\nDownload this file with a browser, save it in ${ROOT}, and run the command again:\n${repo.url}/archive/${repo.sha}.zip`);
  }
  git(dir, 'checkout', '-q', 'FETCH_HEAD');
}

// One prepared copy of each repository, with its dependencies.
function cache(task) {
  const name = task.repo;
  const repo = task.folder ? task : repos.find((r) => r.name === name);
  const dir = path.join(ROOT, 'cache', name);
  if (fs.existsSync(path.join(dir, '.git', 'ready'))) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // Only committed files, and nothing in the original folder changes.
  if (task.folder) git(ROOT, 'clone', '-q', '--no-hardlinks', task.folder, dir);
  else { git(dir, 'init', '-q'); download(repo, dir); }
  // The Java version chosen for ktk in this repository also counts in the copy.
  const settings = task.folder && path.join(task.folder, '.ktk.json');
  if (settings && fs.existsSync(settings)) fs.copyFileSync(settings, path.join(dir, '.ktk.json'));
  for (const command of repo.setup.filter((c) => task.folder || !c.startsWith('gradlew'))) if (run(command, dir) !== 0) throw new Error(`setup failed: ${command}\nin ${dir}`);
  fs.writeFileSync(path.join(dir, '.git', 'ready'), '');
  return dir;
}

function inject(task, dir) {
  for (const [file, from, to] of task.edits) {
    edit(path.join(dir, file), file, from, to, Boolean(task.folder));
  }
}

const find = (id) => { const task = tasks.find((t) => t.id === id); if (!task) throw new Error(usage()); return task; };

function start(id, mode, quiet) {
  const task = find(id);
  if (!MODES.includes(mode)) throw new Error(usage());
  const dir = path.join(ROOT, 'runs', `${id}-${mode}-${Date.now()}`);
  copy(cache(task), dir);
  inject(task, dir);
  // A new history with one commit, so that "git diff" does not reveal the fault.
  fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
  git(dir, 'init', '-q');
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.ktk.json\n');
  const settings = path.join(dir, '.ktk.json');
  fs.writeFileSync(settings, `${JSON.stringify({ ...(fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : {}), mode })}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'Initial commit');
  fs.writeFileSync(CURRENT, JSON.stringify({ id, mode, dir, start: Date.now() }));
  if (!quiet) say(`\nFolder: ${dir}\n\n1. Open this folder in Kiro and start a new session.\n2. Use the same model and settings in every run.\n3. Send exactly this prompt and nothing else:\n\n${task.prompt}\n\n4. When Kiro stops, read "Est. Credits Used" below the answer, and run: node bench/ab.js finish <credits>`);
  return { dir, prompt: task.prompt };
}

function finish(credits) {
  if (!(credits >= 0)) throw new Error(usage());
  const { id, mode, dir, start: from } = JSON.parse(fs.readFileSync(CURRENT, 'utf8'));
  const task = find(id);
  const until = Date.now();
  const changed = git(dir, 'status', '--porcelain', '-uall').split('\n').filter(Boolean).map((l) => l.slice(3));
  const testsChanged = changed.filter(isTest);
  say(`checking: ${task.check}`);
  const passed = run(task.check, dir, true) === 0;
  const stats = readStats(createContext()).filter((r) => r.t >= from && r.t <= until);
  const tools = stats.filter((r) => !['show', 'raw'].includes(r.cmd));
  const result = {
    id, mode, credits, success: passed && testsChanged.length === 0, minutes: Math.round((until - from) / 6000) / 10,
    ktkRuns: tools.length, ktkMode: [...new Set(tools.map((r) => r.mode))], shortened: countRecovery(stats).cut, fetchedAgain: countRecovery(stats).total,
  };
  fs.appendFileSync(RESULTS, `${JSON.stringify(result)}\n`);
  fs.rmSync(CURRENT);
  say(`stored: ${JSON.stringify(result)}`);
  if (testsChanged.length) say(`counted as failed, because tests were changed: ${testsChanged.join(', ')}`);
  if (tools.length === 0) say('warning: no command passed through ktk; is the hook installed ("ktk doctor")?');
  if (tools.some((r) => r.mode !== mode)) say('warning: ktk used another mode; repeat this run');
  return result;
}

const median = (list) => { const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

// Probability of a result at least this uneven when both modes are equally good (sign test).
function signTest(a, b) {
  const n = a + b;
  let p = 0;
  let c = 1;
  for (let k = 0; k <= Math.min(a, b); k++) { p += c / 2 ** n; c = (c * (n - k)) / (k + 1); }
  return Math.min(1, 2 * p);
}

function reportLines(all) {
  const rows = [];
  for (const t of tasks) {
    const [a, b] = MODES.map((m) => all.filter((r) => r.id === t.id && r.mode === m));
    if (a.length && b.length) rows.push({ id: t.id, a, b, credits: [a, b].map((x) => mean(x.map((r) => r.credits))) });
  }
  if (rows.length === 0) return ['no task was run in both modes yet'];
  const rate = (i) => mean(rows.map((r) => mean([r.a, r.b][i].map((x) => Number(x.success)))));
  const change = rows.filter((r) => r.credits[1] > 0).map((r) => r.credits[0] / r.credits[1] - 1);
  const cheaper = change.filter((c) => c < 0).length;
  const dearer = change.filter((c) => c > 0).length;
  const filterRuns = rows.flatMap((r) => r.a);
  const again = filterRuns.reduce((n, r) => n + r.fetchedAgain, 0) / Math.max(1, filterRuns.reduce((n, r) => n + r.ktkRuns, 0));
  const pct = (n) => `${n > 0 ? '+' : ''}${Math.round(n * 1000) / 10}%`;
  const verdict = (ok) => (ok ? 'reached' : 'NOT reached');
  return [
    '| Task | Credits filter | Credits mask-only | Change | Success filter | Success mask-only |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.credits[0].toFixed(2)} | ${r.credits[1].toFixed(2)} | ${r.credits[1] ? pct(r.credits[0] / r.credits[1] - 1) : '-'} | ${r.a.filter((x) => x.success).length}/${r.a.length} | ${r.b.filter((x) => x.success).length}/${r.b.length} |`),
    '',
    `Median change of credits: ${change.length ? pct(median(change)) : '-'} (${cheaper} tasks cheaper, ${dearer} more expensive, sign test p = ${signTest(cheaper, dearer).toFixed(2)})`,
    `Credits not higher:       ${verdict(change.length > 0 && median(change) <= 0)}`,
    `Success not lower:        ${verdict(rate(0) >= rate(1))} (${pct(rate(0)).replace('+', '')} and ${pct(rate(1)).replace('+', '')})`,
    `Fetched again below 5%:   ${verdict(again < 0.05)} (${pct(again).replace('+', '')})`,
    ...(rows.length < tasks.length ? [`Only ${rows.length} of ${tasks.length} tasks are complete.`] : []),
    'Only large differences are reliable: p below 0.05 needs 9 of 10 tasks, or 6 of 6, in one direction.',
  ];
}

// Alternating order, so that neither mode always comes second.
const order = () => tasks.flatMap((t, i) => (i % 2 ? [...MODES].reverse() : MODES).map((m) => [t.id, m]));

function plan() {
  for (const [id, m] of order()) say(`${results().some((r) => r.id === id && r.mode === m) ? 'done' : '    '}  node bench/ab.js start ${id} ${m}`);
}

function verify(id) {
  let bad = 0;
  for (const task of id ? [find(id)] : tasks) {
    const dir = path.join(ROOT, 'verify');
    fs.rmSync(dir, { recursive: true, force: true });
    copy(cache(task), dir);
    const before = run(task.check, dir, true);
    inject(task, dir);
    const after = run(task.check, dir, true);
    const ok = before === 0 && after !== 0;
    if (!ok) bad++;
    say(`${ok ? 'ok    ' : 'DEFECT'} ${task.id}: exit code ${before} without the fault, ${after} with it`);
    if (before !== 0) say(`       the check fails without the fault; run it in ${path.join(ROOT, 'cache', task.repo)} to see why: ${task.check}`);
    else if (!ok) say('       no test finds the fault; choose another edit or another check');
  }
  return bad ? 1 : 0;
}

function main([command, ...args]) {
  const load = () => { if (fs.existsSync(LOCAL)) tasks = parseTasks(fs.readFileSync(LOCAL, 'utf8'), LOCAL); };
  load();
  const report = () => reportLines(results()).join('\n');
  if (command === 'auto') return require('./auto').auto(args, { ROOT, LOCAL, MODES, env: ENV, say, git, command: viaKtk, cache, copy, edit, start, results, order, report, load, finish, dropLast });
  if (command === 'plan') return plan();
  if (command === 'start' && args.length === 2) { start(...args); return 0; }
  if (command === 'finish' && args.length === 1) { finish(Number(args[0].replace(',', '.'))); return 0; }
  if (command === 'report') return say(report());
  if (command === 'verify') return verify(args[0]);
  throw new Error(usage());
}
if (require.main === module) {
  Promise.resolve().then(() => main(process.argv.slice(2))).then((code) => { process.exitCode = code || 0; }, (e) => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; });
}
module.exports = { reportLines, signTest };
