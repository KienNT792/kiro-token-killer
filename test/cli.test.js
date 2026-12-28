'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BIN = path.join(__dirname, '..', 'bin', 'ktk.js');
const windows = { skip: process.platform !== 'win32' && 'needs Windows' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-'));
const cwd = tmp();
const home = tmp();
const userHome = tmp();
const ktk = (args, { env = {}, input = '' } = {}) => spawnSync(process.execPath, [BIN, ...args], {
  cwd, input, encoding: 'utf8', env: { ...process.env, KTK_HOME: home, HOME: userHome, USERPROFILE: userHome, ...env },
});

test('git status on a clean repository', windows, () => {
  spawnSync('git', ['init', '-q'], { cwd });
  const r = ktk(['git', 'status']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /clean/);
});

test('batch files get exact arguments and return their exit code', windows, () => {
  fs.writeFileSync(path.join(cwd, 'gradlew.bat'), ['@echo off', 'echo error: %*', 'exit /b 3'].join('\r\n'));
  const r = ktk(['gradle', 'test', 'a b']);
  assert.strictEqual(r.status, 3, r.stderr);
  assert.match(r.stdout, /"a b"/);
  assert.match(r.stdout, /--console=plain/);
  assert.strictEqual(ktk(['gradle', 'test'], { env: { KTK_DISABLED: '1' } }).status, 3);
  const bad = ktk(['gradle', 'test', '%PATH%']);
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /not supported for batch files/);
});

test('Git for Windows tools receive patterns unexpanded', windows, () => {
  const dir = tmp();
  for (const n of ['a.java', 'b.java']) fs.writeFileSync(path.join(dir, n), 'needle\n');
  const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: home } });
  const found = run(['find', '.', '-name', '*.java']);
  assert.strictEqual(found.status, 0, found.stdout + found.stderr);
  assert.match(found.stdout, /a\.java[\s\S]*b\.java|b\.java[\s\S]*a\.java/);
  assert.match(run(['grep', '-rn', 'needle', '.']).stdout, /a\.java:1:needle/);
  assert.match(run(['ls']).stdout, /a\.java/);
});

test('findstr groups matches by file', windows, () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'com', 'acme'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'com', 'acme', 'OrderService.java'), Array.from({ length: 60 }, (_, i) => `x ORDER ${i}\r\ny`).join('\r\n'));
  const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: home } });
  assert.match(run(['findstr', '/s', '/n', '/c:ORDER ', '*.java']).stdout, /^com\/acme\/OrderService\.java\n 1:x ORDER 0\n 3:x ORDER 1\n[\s\S]* 119:x ORDER 59\n$/);
  assert.strictEqual(run(['findstr', '/s', '/m', 'ORDER', '*.java']).stdout.trim(), 'com\\acme\\OrderService.java');
});

test('hook', () => {
  const ok = ktk(['hook'], { input: '{"tool_input":{"command":"git status"}}' });
  assert.strictEqual(ok.status, 0);
  assert.match(ok.stdout, /ktk git status/);
  const bad = ktk(['hook'], { input: 'x' });
  assert.strictEqual(bad.status, 0);
  assert.strictEqual(bad.stdout, '');
  ktk(['hook'], { input: 'PAYLOAD', env: { KTK_DEBUG: '1' } });
  assert.match(fs.readFileSync(path.join(home, 'hook-debug.log'), 'utf8'), /PAYLOAD/);
});

test('install and uninstall through the command line', () => {
  const hookFile = (root) => path.join(root, '.kiro', 'hooks', 'ktk.json');
  assert.strictEqual(ktk(['install', '-g', 'kiro']).status, 0);
  assert.ok(fs.existsSync(hookFile(userHome)));
  assert.strictEqual(ktk(['install', 'kiro']).status, 0);
  assert.ok(fs.existsSync(hookFile(cwd)));
  assert.strictEqual(ktk(['uninstall', '-g', 'kiro']).status, 0);
  assert.ok(!fs.existsSync(hookFile(userHome)));
  assert.ok(fs.existsSync(hookFile(cwd)));
  assert.strictEqual(ktk(['uninstall', '--all']).status, 0);
  assert.ok(!fs.existsSync(hookFile(cwd)));
});

test('update --refresh repairs an installed hook', () => {
  const file = path.join(userHome, '.kiro', 'hooks', 'ktk.json');
  ktk(['install', '-g', 'kiro']);
  const expected = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, expected.replace('bin/ktk.js', 'old/ktk.js'));
  assert.strictEqual(ktk(['update', '--refresh']).status, 0);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), expected);
  ktk(['uninstall', '--all']);
});

test('hidden lines can be shown later', () => {
  const dir = tmp();
  for (let i = 0; i < 430; i++) {
    const folder = path.join(dir, 'src', 'main', 'java', 'com', 'acme', `m${i % 2}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `Class${String(i).padStart(3, '0')}.java`), '');
  }
  const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: home } });
  const first = run(['dir', '/s', '/b', '*.java']);
  assert.strictEqual(first.status, 0);
  const [, id, range] = /lines 401-433 of 433 hidden; show them: ktk show (\w{4}) (\d+-\d+)\]/.exec(first.stdout);
  const rest = run(['show', id, range]).stdout.trim().split('\n');
  assert.deepStrictEqual(rest.slice(0, 3), ['src/main/java/com/acme/', ' m1/', '  Class365.java']);
  assert.strictEqual(rest[rest.length - 1], '[ktk: lines 401-433 of 433]');
  assert.strictEqual(rest.length, 36);
  assert.match(run(['show', 'zzzz']).stderr, /no saved output "zzzz"/);
  assert.match(run(['show', id, 'raw']).stderr, /has no raw output/);
  assert.strictEqual(run(['show', id, '999']).status, 1);
});

test('exit codes and rewrite', () => {
  for (const args of [['nope'], ['init', '--x'], ['install'], ['install', '-g'], ['install', 'cursor'], ['uninstall'], ['uninstall', '--all', 'kiro'], ['update', '--x'], ['update', '--check', '--refresh']]) assert.strictEqual(ktk(args).status, 1);
  for (const args of [['doctor'], ['gain'], ['--help'], ['--version']]) assert.strictEqual(ktk(args).status, 0);
  assert.strictEqual(ktk(['rewrite', 'mvn test']).stdout, 'ktk mvn test\n');
  assert.strictEqual(ktk(['rewrite', 'dir']).stdout, '(unchanged)\n');
});

test('sensitive data never reaches the output or the disk', () => {
  const dir = tmp();
  const data = tmp();
  const run = (args, env = {}, input = '') => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, input, encoding: 'utf8', env: { ...process.env, KTK_HOME: data, ...env } });
  fs.writeFileSync(path.join(dir, '.env'), 'DB_PASSWORD=Zx9!demoPass\nPORT=8080\n');
  const env = run(['cat', '.env']);
  assert.strictEqual(env.stdout, 'DB_PASSWORD=[MASKED:password]\nPORT=8080\n[ktk: masked password x1]\n');
  fs.writeFileSync(path.join(dir, 'big.log'), Array.from({ length: 500 }, (_, i) => `row ${i} Zx9!demoPass`).join('\n'));
  run(['cat', 'big.log']);
  run(['hook'], { KTK_DEBUG: '1' }, '{"tool_input":{"command":"mvn test -Dpw=Zx9!demoPass"}}');
  assert.match(fs.readFileSync(path.join(data, 'hook-debug.log'), 'utf8'), /MASKED:password/);
  const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of files(data)) assert.ok(!fs.readFileSync(f, 'utf8').includes('demoPass'), f);
  fs.writeFileSync(path.join(data, 'masking.json'), '{bad');
  const bad = run(['cat', '.env']);
  assert.strictEqual(bad.status, 1);
  assert.strictEqual(bad.stdout, '');
  assert.match(bad.stderr, /masking\.json/);
});

test('batch output, saved logs, ktk raw and git diff are masked', windows, () => {
  const dir = tmp();
  const data = tmp();
  const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: data } });
  fs.writeFileSync(path.join(dir, 'gradlew.bat'), ['@echo off', 'echo ^> Task :compileJava', 'echo error: password=demo-7 phone=0901234567', 'exit /b 3'].join('\r\n'));
  const built = run(['gradle', 'test']);
  assert.strictEqual(built.status, 3, built.stderr);
  assert.match(built.stdout, /password=\[MASKED:password\] phone=\[MASKED:phone\]/);
  assert.match(built.stdout, /\[ktk: masked password x1, phone x1\]\s*$/);
  const logs = path.join(data, 'logs');
  for (const f of fs.existsSync(logs) ? fs.readdirSync(logs) : []) assert.ok(!fs.readFileSync(path.join(logs, f), 'utf8').includes('demo-7'));
  const raw = run(['raw', 'node', '-e', "console.log('password=demo-7');console.error('phone=0901234567');process.exit(3)"]);
  assert.strictEqual(raw.status, 3, raw.stderr);
  assert.match(raw.stdout, /password=\[MASKED:password\]/);
  assert.match(raw.stderr, /phone=\[MASKED:phone\]/);
  const git = (...a) => spawnSync('git', a, { cwd: dir });
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'application.yml'), 'password: demo-7\n');
  git('add', '-A');
  assert.match(run(['git', 'diff', '--cached']).stdout, /\+password: \[MASKED:password\]/);
});

test('a background process that keeps the pipes open does not block', { ...windows, timeout: 20000 }, () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'daemon.js'), "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true }).unref(); console.log('BUILD done'); process.exitCode = 4;");
  fs.writeFileSync(path.join(dir, 'gradlew.bat'), `@"${process.execPath}" daemon.js\r\n@exit /b 4\r\n`);
  const file = path.join(dir, 'out.txt');
  const out = fs.openSync(file, 'w');
  const start = Date.now();
  const r = spawnSync(process.execPath, [BIN, 'gradle', 'test'], { cwd: dir, stdio: ['ignore', out, out], env: { ...process.env, KTK_HOME: tmp() } });
  assert.strictEqual(r.status, 4);
  assert.match(fs.readFileSync(file, 'utf8'), /BUILD done/);
  assert.ok(Date.now() - start < 15000);
});

test('the mode "mask-only" prints everything and only masks', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.ktk.json'), '{"mode":"mask-only"}');
  fs.writeFileSync(path.join(dir, 'big.log'), `${Array.from({ length: 500 }, (_, i) => `row ${i}`).join('\n')}\npassword=demo-7\n`);
  const r = spawnSync(process.execPath, [BIN, 'cat', 'big.log'], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: tmp() } });
  assert.strictEqual(r.stdout, `${Array.from({ length: 500 }, (_, i) => `row ${i}`).join('\n')}\npassword=[MASKED:password]\n[ktk: masked password x1]\n`);
});

test('ktk accepts wrappers and runs unknown tools unfiltered', windows, () => {
  const dir = tmp();
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, KTK_HOME: home } });
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'jest.cmd'), '@echo jest %*\r\n@exit /b 5\r\n');
  for (const args of [['npx', 'jest', 'a.test.js'], ['npx', '--yes', 'jest', 'a.test.js'], ['--part', 'npx', 'jest', 'a.test.js']]) {
    const r = run(...args);
    assert.strictEqual(r.status, 5, r.stderr);
    assert.match(r.stdout, /jest "?a\.test\.js/);
  }
  const node = run('node', '-e', "console.log('pwd=abc1');process.exit(4)");
  assert.strictEqual(node.status, 4);
  assert.match(node.stdout, /pwd=\[MASKED:password\]/);
  assert.match(run('set', 'x').stderr, /set not found on PATH; run commands of cmd\.exe/);
});

test('ktk done keeps the exit code of the command', windows, () => {
  const bin = tmp();
  fs.writeFileSync(path.join(bin, 'ktk.cmd'), `@"${process.execPath}" "${BIN}" %*\r\n`);
  // Through stdin, because %^errorlevel% is meant for the command line of a terminal.
  const r = spawnSync(process.env.ComSpec, ['/d', '/q'], { input: `cd /d "${bin}"\r\nktk mark & node -e "process.exit(7)" & call ktk done %^errorlevel%\r\necho code=%errorlevel%\r\nexit /b 0\r\n`, encoding: 'utf8' });
  assert.match(r.stdout, /code=7/);
});

test('the commands of the hook work in cmd.exe', windows, () => {
  const dir = path.join(tmp(), 'my api');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'found it\r\n');
  const appData = tmp();
  fs.mkdirSync(path.join(appData, 'Kiro', 'User'), { recursive: true });
  fs.writeFileSync(path.join(appData, 'Kiro', 'User', 'settings.json'), '{"terminal.integrated.defaultProfile.windows":"Command Prompt"}');
  const env = { ...process.env, KTK_HOME: tmp(), APPDATA: appData };
  const install = spawnSync(process.execPath, [BIN, 'install', '-g', 'kiro', '--terminal'], { encoding: 'utf8', env: { ...env, USERPROFILE: tmp() } });
  assert.strictEqual(install.status, 0, install.stderr);
  const bin = tmp();
  fs.writeFileSync(path.join(bin, 'ktk.cmd'), `@"${process.execPath}" "${BIN}" %*\r\n`);
  env[Object.keys(env).find((k) => k.toUpperCase() === 'PATH')] = `${bin};${process.env.PATH}`;
  const ask = (command) => {
    const hook = spawnSync(process.execPath, [BIN, 'hook'], { input: JSON.stringify({ cwd: 'C:\\', tool_input: { command, cwd: dir } }), encoding: 'utf8', env });
    const input = JSON.parse(hook.stdout).hookSpecificOutput.updatedInput;
    assert.strictEqual('cwd' in input, false);
    return spawnSync(process.env.ComSpec, ['/d', '/s', '/c', `"${input.command}"`], { cwd: 'C:\\', env, encoding: 'utf8', windowsVerbatimArguments: true });
  };
  assert.match(ask('type a.txt').stdout, /found it/);
  assert.match(ask('grep -rn found .').stdout, /a\.txt/);
  const several = ask('type a.txt && node -e "process.exit(6)"');
  assert.match(several.stdout, /found it/);
  assert.strictEqual(several.status, 6);
});

test('commands without output report how they ended', windows, () => {
  const maven = tmp();
  const dataDir = tmp();
  fs.mkdirSync(path.join(maven, 'bin'));
  fs.writeFileSync(path.join(maven, 'bin', 'mvn.cmd'), '@if "%WARN%"=="1" echo WARNING: deprecated\r\n@exit /b 0\r\n');
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ maven: { home: maven } }));
  const mvn = (env) => ktk(['mvn', '-q', '-DskipTests', 'compile'], { env: { KTK_HOME: dataDir, ...env } });
  assert.strictEqual(mvn({}).stdout, '[ktk: ok, exit code 0, no output]\n');
  assert.match(mvn({ WARN: '1' }).stdout, /^\[ktk: exit code 0\]\nWARNING: deprecated/);
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ mode: 'mask-only', maven: { home: maven } }));
  assert.strictEqual(mvn({}).stdout, '[ktk: ok, exit code 0, no output]\n');
  const none = ktk(['grep', '-rn', 'zz-not-here', '.'], { env: { KTK_HOME: tmp() } });
  assert.deepStrictEqual([none.status, none.stdout], [1, '[ktk: no matches]\n']);
  // The output of "ktk raw" stays unchanged, for example in a file.
  const raw = ktk(['raw', 'node', '-e', 'process.exit(4)']);
  assert.deepStrictEqual([raw.status, raw.stdout, raw.stderr], [4, '', '[ktk: exit code 4, no output]\n']);
});
