const vscode = require('vscode'); const fs = require('fs'); const path = require('path');
const E = '$e]633;'; const S = '$e\\'; const cmd = 'C:\\Windows\\System32\\cmd.exe';
const P1 = `${E}D${S}${E}A${S}$p$g${E}B${S}`; const P2 = `${P1}${E}C${S}`;
const F = path.join(__dirname, 'fake.js');
const V = [
  ['P1 marks CD', { shellPath: cmd, env: { PROMPT: P1 } }, 'CD'], ['P1 marks CDw', { shellPath: cmd, env: { PROMPT: P1 } }, 'CDw'], ['P1 marks C', { shellPath: cmd, env: { PROMPT: P1 } }, 'C'],
  ['P2 none', { shellPath: cmd, env: { PROMPT: P2 } }, '-'], ['P2 marks CDw', { shellPath: cmd, env: { PROMPT: P2 } }, 'CDw'], ['P2 marks C', { shellPath: cmd, env: { PROMPT: P2 } }, 'C'],
  ['git bash', { shellPath: 'C:\\Program Files\\Git\\bin\\bash.exe' }, '-'],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
exports.run = async () => {
  const log = (o) => fs.appendFileSync(process.env.PROBE_OUT, `${JSON.stringify(o)}\n`);
  log({ version: vscode.version });
  for (const [name, opt, mark] of V) {
    const t = vscode.window.createTerminal({ name, ...opt }); t.show();
    for (let i = 0; i < 100 && !t.shellIntegration; i++) await sleep(100);
    if (!t.shellIntegration) { log({ name, integration: false }); continue; }
    await sleep(500);
    const sum = { name, runs: 0, complete: 0, first: 0, last: 0, code: 0, early: 0, noEnd: 0, sample: '' };
    for (let k = 0; k < 12; k++) {
      const ms = [50, 1500, 2500][k % 3];
      const pre = name === 'git bash' ? '' : (k % 2 ? 'cd /d "C:\\Windows" && ' : '');
      const s = Date.now(); let ended = null; let out = '';
      const d2 = vscode.window.onDidEndTerminalShellExecution((e) => { if (e.terminal === t) ended = ended ?? { ms: Date.now() - s, code: e.exitCode }; });
      const ex = t.shellIntegration.executeCommand(`${pre}node "${F.replace(/\\/g, '/')}" ${ms} ${mark} 3`);
      let read = false; (async () => { for await (const d of ex.read()) out += d; read = true; })().catch(() => {});
      for (let i = 0; i < 80 && !ended; i++) await sleep(100);
      await sleep(400);
      const f = out.includes('first line'); const l = out.includes('last line'); let rows = 0; for (let i = 0; i < 60; i++) if (out.includes(`row ${i} x`)) rows++;
      sum.runs++; if (f) sum.first++; if (l) sum.last++; if (f && l && rows === 60) sum.complete++; else sum.sample = `${k}:${rows}:${out.slice(0, 200)}`;
      if (!ended) sum.noEnd++; else { if (ended.code === 3) sum.code++; if (ended.ms < ms) sum.early++; }
      d2.dispose();
    }
    log(sum); t.dispose();
  }
};
