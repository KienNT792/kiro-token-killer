'use strict';
// Runs real commands in a Command Prompt terminal of Visual Studio Code, on which Kiro is based, and checks that the
// output and the exit code arrive. Usage (Windows, ktk installed with "npm install -g ."):
//   npm install --no-save @vscode/test-electron, then: node bench/terminal/run.js [version ...]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { runTests } = require('@vscode/test-electron');

(async () => {
  let failed = false;
  for (const version of process.argv.length > 2 ? process.argv.slice(2) : ['stable']) {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'ktk-terminal-'));
    const settings = path.join(appData, 'Kiro', 'User', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, '{\n  "terminal.integrated.defaultProfile.windows": "Command Prompt"\n}\n');
    const env = { ...process.env, APPDATA: appData, KTK_HOME: path.join(appData, 'ktk') };
    for (const active of [false, true]) {
      if (active) execSync('ktk install -g kiro --terminal', { env, stdio: 'inherit' });
      const out = path.join(appData, `result-${active}.txt`);
      try {
        await runTests({
          version, extensionDevelopmentPath: __dirname, extensionTestsPath: path.join(__dirname, 'probe.js'),
          extensionTestsEnv: { PROBE_OUT: out, PROBE_APPDATA: appData, KTK_HOME: env.KTK_HOME },
          launchArgs: ['--disable-workspace-trust', '--user-data-dir', path.join(appData, 'Kiro'), appData],
        });
      } catch { if (active) failed = true; }
      process.stdout.write(`\nRESULT ${version}, ktk terminal setting ${active ? 'on' : 'off'}\n${fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : 'no result\n'}`);
    }
  }
  process.exitCode = failed ? 1 : 0;
})();
