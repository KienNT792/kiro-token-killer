const vscode = require('vscode'); const fs = require('fs'); const path = require('path');
const E = '$e]633;'; const S = '$e\\';
const cmd = 'C:\\Windows\\System32\\cmd.exe';
const V = {
  'cmd plain': { shellPath: cmd },
  'cmd P1 D A B': { shellPath: cmd, env: { PROMPT: `${E}D${S}${E}A${S}$p$g${E}B${S}` } },
  'cmd P2 D A B C': { shellPath: cmd, env: { PROMPT: `${E}D${S}${E}A${S}$p$g${E}B${S}${E}C${S}` } },
  'cmd P3 A B': { shellPath: cmd, env: { PROMPT: `${E}A${S}$p$g${E}B${S}` } },
  'git bash': { shellPath: 'C:\\Program Files\\Git\\bin\\bash.exe' },
};
const C = ['echo hello', 'ping -n 5 127.0.0.1 >nul & echo late', 'node -e "setTimeout(()=>{console.log(\'ktk-like\');process.exit(3)},3000)"', 'echo again'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
exports.run = async () => {
  const log = (o) => fs.appendFileSync(process.env.PROBE_OUT, `${JSON.stringify(o)}\n`);
  log({ version: vscode.version });
  for (const [name, opt] of Object.entries(V)) {
    const t0 = Date.now();
    const t = vscode.window.createTerminal({ name, ...opt }); t.show();
    for (let i = 0; i < 100 && !t.shellIntegration; i++) await sleep(100);
    log({ name, integration: Boolean(t.shellIntegration), afterMs: Date.now() - t0 });
    if (!t.shellIntegration) { t.dispose(); continue; }
    for (const c of C) {
      const line = name === 'git bash' ? c.replace('ping -n 5 127.0.0.1 >nul &', 'sleep 4;') : c;
      const s = Date.now(); let started = null; let ended = null; let out = '';
      const d1 = vscode.window.onDidStartTerminalShellExecution((e) => { if (e.terminal === t) started = started ?? Date.now() - s; });
      const d2 = vscode.window.onDidEndTerminalShellExecution((e) => { if (e.terminal === t) ended = ended ?? { ms: Date.now() - s, code: e.exitCode }; });
      const ex = t.shellIntegration.executeCommand(line);
      (async () => { try { for await (const d of ex.read()) out += d; } catch (e) { out += `ERR ${e.message}`; } })();
      for (let i = 0; i < 100 && !ended; i++) await sleep(100);
      await sleep(300);
      log({ name, line: line.slice(0, 40), started, ended, out: out.slice(-400) });
      d1.dispose(); d2.dispose();
    }
    t.dispose();
  }
};
