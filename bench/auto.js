'use strict';
// "node bench/ab.js auto <repository> [...]": creates the tasks and leads through all runs.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const { repoKey } = require('./local');
const { mutations, varied, compileFault, javaPairs, angularPairs, angularCheck } = require('./mutate');

const exists = (dir, name) => fs.existsSync(path.join(dir, name));
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } };

// Input line by line. The end of the input counts as "q".
function createPrompt() {
  const rl = readline.createInterface({ input: process.stdin });
  const lines = [];
  let waiting = null;
  let closed = false;
  rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l.trim()); } else lines.push(l.trim()); });
  rl.on('close', () => { closed = true; if (waiting) waiting('q'); });
  const ask = (question) => {
    process.stdout.write(question);
    if (lines.length) return Promise.resolve(lines.shift());
    return closed ? Promise.resolve('q') : new Promise((resolve) => { waiting = resolve; });
  };
  return { ask, close: () => rl.close() };
}

// Setup commands to try, best first.
function projectType(dir) {
  if (exists(dir, 'pom.xml')) return { type: 'Java, Maven', build: 'maven', setups: [['mvn -q -DskipTests test-compile'], ['mvn -q -DskipTests package']] };
  if (exists(dir, 'gradlew.bat')) return { type: 'Java, Gradle', build: 'gradle', setups: [['gradlew -q testClasses']] };
  if (exists(dir, 'angular.json')) {
    const setups = exists(dir, 'pnpm-lock.yaml') ? [['npx pnpm install --frozen-lockfile']]
      : exists(dir, 'yarn.lock') ? [['npx yarn install --frozen-lockfile']]
        : exists(dir, 'package-lock.json') ? [['npm ci --no-audit --no-fund'], ['npm ci --no-audit --no-fund --legacy-peer-deps']] : [['npm install --no-audit --no-fund'], ['npm install --no-audit --no-fund --legacy-peer-deps']];
    return { type: 'Angular', build: 'angular', setups };
  }
  return null;
}

async function auto(args, ab) {
  const { ROOT, LOCAL, say, git } = ab;
  // Reads the repository of the user with its own settings, and without refreshing its index.
  const ask = (folder, ...rest) => {
    const r = spawnSync('git', rest, { cwd: folder, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    if (r.status !== 0) throw new Error(`git ${rest[0]} failed in ${folder}: ${r.error ? r.error.message : r.stderr.trim()}`);
    return r.stdout.trimEnd();
  };
  const prompt = createPrompt();

  let lastOutput = '';
  const reason = () => lastOutput.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/).filter((l) => l.trim() && !/^\[ERROR\]\s*$|full stack trace|Re-run Maven|For more information about|\[Help 1\] http|After correcting the problems|mvn <args>/.test(l)).slice(-8).map((l) => `      ${l.slice(0, 200)}`).join('\n');

  // Ends the whole process tree, because a fault can make a test hang.
  const check = (command, cwd) => new Promise((resolve) => {
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${ab.command(command)}"`], { cwd, windowsVerbatimArguments: true, stdio: ['ignore', 'pipe', 'pipe'], env: ab.env });
    let late = false;
    lastOutput = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { lastOutput = (lastOutput + d).slice(-5000); });
    const timer = setTimeout(() => { late = true; spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); }, 5 * 60 * 1000);
    const end = (code) => { clearTimeout(timer); resolve(late ? 'timeout' : code); };
    child.on('error', () => end(127));
    child.on('close', end);
  });

  function repository(input) {
    const folder = path.resolve(input.replace(/^"|"$/g, ''));
    if (!fs.existsSync(folder)) throw new Error(`${folder} does not exist`);
    const top = path.resolve(ask(folder, 'rev-parse', '--show-toplevel'));
    if (fs.realpathSync.native(top).toLowerCase() !== fs.realpathSync.native(folder).toLowerCase()) throw new Error(`${folder} is not the root folder of its git repository; use ${top}`);
    const project = projectType(folder);
    if (!project) throw new Error(`${folder} has no pom.xml, gradlew.bat or angular.json in its root folder`);
    const changed = ask(folder, 'status', '--porcelain').split('\n').filter(Boolean).length;
    say(`\n${folder}\n  ${project.type}${project.build === 'angular' ? ` (Node ${process.version})` : ''}, branch ${ask(folder, 'rev-parse', '--abbrev-ref', 'HEAD')}, commit ${ask(folder, 'rev-parse', '--short', 'HEAD')}${changed ? `, ${changed} uncommitted files are left out` : ''}`);
    return { folder, ...project };
  }

  function prepare(repo) {
    for (const [i, setup] of repo.setups.entries()) {
      say(`  preparing a copy: ${setup.join(' && ')}`);
      try { return { setup, dir: ab.cache({ repo: repoKey(repo.folder, setup), folder: repo.folder, setup }) }; } catch (e) { if (i === repo.setups.length - 1) throw e; say(`  ${e.message.split('\n')[0]}, trying another command`); }
    }
    return null;
  }

  async function createTasks(repo, wanted, prefix) {
    const { setup, dir: source } = prepare(repo);
    const dir = path.join(ROOT, 'generate');
    fs.rmSync(dir, { recursive: true, force: true });
    ab.copy(source, dir);
    const files = git(dir, 'ls-files').split('\n');
    const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
    const pairs = repo.build === 'angular'
      ? angularPairs(files, read, angularCheck(json(path.join(dir, 'angular.json')), json(path.join(dir, 'package.json')), files.some((f) => /^jest\.config\.[cm]?[jt]s$/.test(f))))
      : javaPairs(files, read, repo.build);
    const candidates = pairs.map((p) => ({ ...p, faults: mutations(read(p.main)) })).filter((p) => p.faults.length).sort((a, b) => b.faults.length - a.faults.length);
    say(`  ${files.filter((f) => /Tests?\.java$|\.spec\.ts$/.test(f)).length} test files, ${candidates.length} usable without database, broker or Spring context`);
    const tasks = [];
    const deadline = Date.now() + 40 * 60 * 1000;
    const add = (p, fault, command) => {
      tasks.push({ id: `${prefix}-${tasks.length + 1}`, folder: repo.folder.replace(/\\/g, '/'), setup, check: command, edits: [{ file: p.main, from: fault.from, to: fault.to }] });
      say(`  ${tasks.length}/${wanted}  ${p.name}: ${fault.kind}`);
    };
    // Returns true when the command finds the fault. The file is restored in any case.
    const detects = async (p, fault, command) => {
      const full = path.join(dir, p.main);
      const original = fs.readFileSync(full);
      try {
        ab.edit(full, p.main, fault.from, fault.to);
        const code = await check(command, dir);
        return code !== 0 && code !== 'timeout';
      } catch { return false; } finally { fs.writeFileSync(full, original); }
    };
    // The build of Angular prints more than the compiler, as in daily work. It can need settings that are missing here.
    const compilers = { maven: ['mvn compile'], gradle: ['gradlew classes'], angular: [
      ...((json(path.join(dir, 'package.json')).scripts || {}).build ? ['npm run build'] : []),
      ...['tsconfig.app.json', 'tsconfig.json'].filter((f) => files.includes(f)).map((f) => `npx tsc --noEmit -p ${f}`).slice(0, 1),
    ] }[repo.build];
    let compile = null;
    for (const c of compilers) {
      if (await check(c, dir) === 0) { compile = c; break; }
      say(`  "${c}" does not pass now:\n${reason()}`);
    }
    // Compile errors are the most frequent fault of an agent, and need no tests.
    const sources = files.filter((f) => (repo.build === 'angular' ? /^src\/.*\.ts$/.test(f) && !/\.spec\.ts$/.test(f) : /(^|\/)src\/main\/java\/.*\.java$/.test(f)));
    let next = 0;
    const addCompileTasks = async (limit) => {
      for (let tries = 0; compile && tasks.length < limit && next < sources.length && tries < 20 && Date.now() < deadline; next++) {
        const main = sources[next];
        const fault = compileFault(read(main));
        if (!fault) continue;
        tries++;
        if (await detects({ main }, fault, compile)) add({ main, name: path.basename(main) }, fault, compile);
      }
    };
    if (wanted > 1) await addCompileTasks(1);
    const kinds = [];
    let failing = 0;
    for (const p of candidates) {
      if (tasks.length >= wanted || Date.now() > deadline) break;
      if (await check(p.check, dir) !== 0) { failing++; say(`  skipped ${p.name}: its test does not pass now${failing === 1 ? `:\n${reason()}` : ''}`); if (failing === 8 && kinds.length === 0) break; continue; }
      for (const fault of varied(p.faults, kinds).slice(0, 5)) {
        if (await detects(p, fault, p.check)) { kinds.push(fault.kind); add(p, fault, p.check); break; }
      }
    }
    if (tasks.length < wanted) {
      say('  not enough suitable tests, adding compile errors');
      await addCompileTasks(wanted);
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    if (tasks.length === 0) say(`  no task found. Run this in ${source} to see why the tests do not pass: ${candidates.length ? candidates[0].check : compilers[0]}`);
    else if (tasks.length < wanted) say(`  only ${tasks.length} tasks found`);
    return tasks;
  }

  function openKiro(dir) {
    const own = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Kiro', 'bin', 'kiro.cmd');
    const exe = fs.existsSync(own) ? `"${own}"` : 'kiro';
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${exe} --new-window "${dir}""`], { windowsVerbatimArguments: true, stdio: 'ignore', timeout: 30000 }).status === 0;
  }

  async function measure() {
    const order = ab.order();
    const isDone = ([id, mode]) => ab.results().some((r) => r.id === id && r.mode === mode);
    const open = order.filter((x) => !isDone(x));
    if (open.length && open.length === order.length) {
      say('\nBefore the first run, in Kiro: select a fixed model, not Auto. When Kiro asks, trust the parent folder "runs", otherwise the hook does not run.');
    }
    for (const [id, mode] of open) {
      const position = order.findIndex((x) => x[0] === id && x[1] === mode) + 1;
      say(`\n=== Run ${position} of ${order.length}: ${id}, ${mode} ===`);
      const run = ab.start(id, mode, true);
      const copied = spawnSync('clip', { input: run.prompt, shell: true }).status === 0;
      const opened = openKiro(run.dir);
      say(`${opened ? 'Kiro opens the folder' : 'Open this folder in Kiro'}: ${run.dir}\n${copied ? 'The prompt is in the clipboard. Paste it into a new session with Ctrl+V' : 'Send this prompt in a new session'}, and add nothing:\n\n${run.prompt}\n`);
      let answer;
      do answer = (await prompt.ask('Kiro has finished: number at "Est. Credits Used" (s = skip, q = stop): ')).toLowerCase().replace(',', '.'); while (!/^(s|q|\d+(\.\d+)?|\.\d+)$/.test(answer));
      if (answer === 'q') break;
      if (answer === 's') continue;
      const result = ab.finish(Number(answer));
      // Dependencies are large and are not needed any more. Kiro can still hold some files.
      try { fs.rmSync(path.join(run.dir, 'node_modules'), { recursive: true, force: true }); } catch { /* stays */ }
      const list = ab.results();
      if (result.ktkRuns === 0 && !/^y/i.test(await prompt.ask('No command passed through ktk. Keep this result and continue? (y/n): '))) {
        ab.dropLast();
        say('The result was removed. Check in Kiro that the folder is trusted, and that "ktk doctor" shows the hook.');
        break;
      }
      if (list.length === 2) {
        const spent = list.reduce((n, r) => n + r.credits, 0);
        if (!/^y/i.test(await prompt.ask(`\nThe first 2 runs used ${spent.toFixed(2)} credits. All ${order.length} runs need roughly ${(spent / 2 * order.length).toFixed(0)}. Continue? (y/n): `))) break;
      }
    }
    say(`\n${ab.report()}`);
    if (order.some((x) => !isDone(x))) say('\nTo continue later: node bench/ab.js auto');
  }

  try {
    if (fs.existsSync(LOCAL)) {
      if (args.length) say(`Using the existing tasks in ${LOCAL}. To start again with other repositories, delete the folder ${ROOT}.`);
    } else {
      let paths = args;
      if (paths.length === 0) {
        const answers = [await prompt.ask('Path of the Java repository (empty = none): '), await prompt.ask('Path of the Angular repository (empty = none): ')];
        paths = answers.filter((a) => a && a !== 'q');
      }
      if (paths.length === 0) throw new Error('no repository was given');
      const repos = paths.map(repository);
      say('\nCreating the tasks. This needs no credits, but can take up to an hour.');
      fs.mkdirSync(ROOT, { recursive: true });
      const tasks = [];
      const count = { java: 0, angular: 0 };
      for (const repo of repos) {
        const kind = repo.build === 'angular' ? 'angular' : 'java';
        say(`\n${repo.folder}`);
        const same = ++count[kind] > 1 ? count[kind] : '';
        tasks.push(...await createTasks(repo, Math.ceil(10 / repos.length), `${kind}${same}`));
      }
      if (tasks.length === 0) throw new Error('no tasks were found');
      fs.writeFileSync(LOCAL, `${JSON.stringify(tasks, null, 2)}\n`);
      say(`\n${tasks.length} tasks are stored in ${LOCAL}. It contains code of your repositories, so keep it on this machine.`);
      if (tasks.length < 6) say('With fewer than 6 tasks, no result can be statistically significant.');
    }
    ab.load();
    await measure();
  } finally { prompt.close(); }
}

module.exports = { auto, projectType };
