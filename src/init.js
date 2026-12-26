'use strict';
const fs = require('fs');
const path = require('path');

const STEERING = `---
inclusion: always
---
# Kiro Token Killer (ktk)

- The shell is cmd.exe. Use cmd syntax. Never run powershell, pwsh or .ps1 files: company policy blocks them.
- Start these commands with \`ktk\`: git status, git diff, git log, git show, mvn, gradle, npm test, npm run build, npm run lint, ng build, ng lint, pytest, tsc, eslint.
- To explore files in the shell use \`ktk tree\`, \`ktk grep -rn <text> <folder>\`, \`ktk find <folder> -name <pattern>\` and \`ktk cat <file>\`.
- Maven: run \`ktk mvn <goals>\`. Never run mvnw or mvnw.cmd.
- Angular tests: run \`ktk ng test --watch=false\`.
- Never add a pipe or a redirect to these commands. ktk already shortens the output.
- If the output ends with \`[ktk full output: <file>]\`, read that file only when the shown lines are not enough.
- For unfiltered output run \`ktk raw <command>\`.
`;

function hookConfig(scriptPath, deny) {
  const script = scriptPath.replace(/\\/g, '/');
  return {
    version: 'v1',
    hooks: [{
      name: 'ktk-rewrite',
      description: 'Run supported shell commands through Kiro Token Killer',
      trigger: 'PreToolUse',
      matcher: 'shell',
      action: { type: 'command', command: `node "${script}" hook${deny ? ' --deny' : ''}` },
      timeout: 10,
    }],
  };
}

function init(cwd, scriptPath, { deny, dryRun }, log) {
  const files = [
    [path.join('.kiro', 'hooks', 'ktk.json'), `${JSON.stringify(hookConfig(scriptPath, deny), null, 2)}\n`],
    [path.join('.kiro', 'steering', 'ktk.md'), STEERING],
  ];
  for (const [rel, content] of files) {
    const file = path.join(cwd, rel);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) { log(`unchanged ${rel}`); continue; }
    if (dryRun) { log(`would write ${rel}`); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    log(`wrote ${rel}`);
  }
}
module.exports = { init, hookConfig, STEERING };
