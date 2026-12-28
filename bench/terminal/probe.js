'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slow = (name, code) => `@echo off\r\nping -n 4 127.0.0.1 >nul\r\necho ${name} %*\r\nexit /b ${code}\r\n`;

exports.activate = () => {};
exports.run = async () => {
  const log = (line) => fs.appendFileSync(process.env.PROBE_OUT, `${line}\n`);
  const dir = path.join(process.env.PROBE_APPDATA, 'my shop');
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'jest.cmd'), slow('jest', 5));
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'tsc.cmd'), '@ping -n 4 127.0.0.1 >nul\r\n@exit /b 0\r\n'); // slow and silent
  fs.writeFileSync(path.join(dir, 'gradlew.bat'), slow('gradle done', 0));
  fs.writeFileSync(path.join(dir, 'a.txt'), Array.from({ length: 200 }, (_, i) => `needle ${i}`).join('\r\n'));
  // [command as the agent sends it, expected text, exit code]
  const cases = [
    ['grep -rn needle .', 'needle 199', 0], ['npx jest a.test.js', 'jest', 5], ['ktk npx jest a.test.js', 'jest', 5], ['gradlew test', 'gradle done', 0],
    ['node -p 6*7', '42', 0], ['echo quick', 'quick', 0], ['node -e "process.exit(7)"', '', 7], ['ktk --version', '1.0.0', 0], ['git --version', 'git version', 0], ['ktk git --version', 'git version', 0], ['type a.txt', 'needle 199', 0], ['ktk grep -rn nothing .', '[ktk: no matches]', 1], ['npx tsc --noEmit', '[ktk: ok, exit code 0, no output]', 0],
    ['node -e "setTimeout(()=>console.log(\'late output\'),3000)"', 'late output', 0], ['gradlew test && npx jest', 'jest', 5], [`cd "${dir}"; type a.txt | findstr 199`, 'needle 199', 0],
  ];
  // The editor process keeps its own APPDATA; the hook must see the one with the Kiro settings.
  const ask = (command) => {
    const res = spawnSync('ktk hook', { shell: true, encoding: 'utf8', env: { ...process.env, APPDATA: process.env.PROBE_APPDATA }, input: JSON.stringify({ cwd: process.env.PROBE_APPDATA, tool_input: { command, cwd: dir } }) });
    return res.stdout ? JSON.parse(res.stdout).hookSpecificOutput.updatedInput.command : command;
  };
  const terminal = vscode.window.createTerminal({ name: 'agent' });
  terminal.show();
  for (let i = 0; i < 100 && !terminal.shellIntegration; i++) await sleep(100);
  if (!terminal.shellIntegration) { log('the terminal does not report the end of commands'); throw new Error('no shell integration'); }
  await sleep(500);
  let bad = 0;
  for (let round = 0; round < 5; round++) {
    for (const [typed, text, code] of cases) {
      const command = ask(typed);
      let end = null;
      let out = '';
      const start = Date.now();
      const listener = vscode.window.onDidEndTerminalShellExecution((e) => { if (e.terminal === terminal) end = end || { ms: Date.now() - start, code: e.exitCode }; });
      const execution = terminal.shellIntegration.executeCommand(command);
      (async () => { for await (const d of execution.read()) out += d; })().catch(() => {});
      for (let i = 0; i < 200 && !end; i++) await sleep(100);
      await sleep(300);
      listener.dispose();
      const visible = out.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
      const ok = end && visible.includes(text) && (code === undefined || end.code === code);
      if (!ok) bad++;
      if (round === 0 || !ok) log(`${ok ? 'ok    ' : 'DEFECT'} ${typed.slice(0, 50)} => ${command.replace(dir, '<dir>')} | ${end ? `${end.ms} ms, exit code ${end.code}` : 'no end'}${ok ? '' : ` | ${JSON.stringify(visible.slice(0, 300))}`}`);
    }
  }
  log(`${cases.length * 5 - bad} of ${cases.length * 5} complete`);
  if (bad) throw new Error(`${bad} defects`);
};
