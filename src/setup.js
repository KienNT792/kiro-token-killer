'use strict';
const fs = require('fs');
const path = require('path');
const { kiroTerminal, addSetting, removeSetting, changeSettings } = require('./terminal');
const { loadConfig } = require('./context');

const STEERING = `---
inclusion: always
---
# Kiro Token Killer (ktk)

- The shell is cmd.exe. Use cmd syntax: join commands with \`&&\`, never with \`;\`, and change the folder with \`cd /d\`. Never run powershell, pwsh or .ps1 files: company policy blocks them.
- Start these commands with \`ktk\`: git status, git diff, git log, git show, mvn, gradle, npm test, npm run build, npm run lint, ng build, ng lint, pytest, tsc, eslint.
- To list files by name use \`ktk dir /s /b <folder>\\<pattern>\`. The output is a tree: each folder is printed once, and its content is indented below it. Join the lines to get the path.
- To explore files in the shell use \`ktk tree\`, \`ktk grep -rn <text> <folder>\`, \`ktk find <folder> -name <pattern>\` and \`ktk cat <file>\`.
- Maven: run \`ktk mvn <goals>\`. Never run mvnw or mvnw.cmd.
- Angular tests: run \`ktk ng test --watch=false\`.
- Never add a pipe or a redirect to these commands. ktk already shortens the output.
- Hidden parts are marked with line numbers. Run the \`ktk show <id> <from>-<to>\` command from the last line only when the shown lines are not enough. Never run the original command again for that.
- \`[MASKED:<type>]\` replaces sensitive data such as passwords, phone numbers and addresses. Never write this text into a file, never guess the value, and never try to read it in another way. When you edit a line that contains it, keep the original value and change only the other parts.
- \`ktk mark\` and \`ktk done\` are added automatically. Never type them.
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

// Each file ktk owns inside a .kiro folder, with the text that proves ktk wrote it.
const FILES = [
  { rel: path.join('hooks', 'ktk.json'), marker: '"ktk-rewrite"', content: (script, deny) => `${JSON.stringify(hookConfig(script, deny), null, 2)}\n` },
  { rel: path.join('steering', 'ktk.md'), marker: '# Kiro Token Killer (ktk)', content: () => STEERING },
];
const DATA_FILES = ['config.json', 'stats.jsonl', 'hook-debug.log', 'projects.json', 'masking.json'];

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const removeIfEmpty = (dir) => { try { fs.rmdirSync(dir); } catch { /* missing or not empty */ } };
const registryFile = (ctx) => path.join(ctx.dataDir, 'projects.json');

function readProjects(ctx) {
  try {
    const list = JSON.parse(read(registryFile(ctx)));
    return Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
  } catch { return []; }
}

function writeProjects(ctx, projects) {
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  fs.writeFileSync(registryFile(ctx), `${JSON.stringify(projects, null, 2)}\n`);
}

function install(ctx, scriptPath, { global, deny, dryRun, terminal = false }, log) {
  const root = global ? ctx.home : ctx.cwd;
  const plan = FILES.map((f) => ({ file: path.join(root, '.kiro', f.rel), marker: f.marker, content: f.content(scriptPath, deny) }));
  for (const { file, marker } of plan) {
    const current = read(file);
    if (current !== null && !current.includes(marker)) throw new Error(`${file} was not created by ktk; rename or delete it first`);
  }
  for (const { file, content } of plan) {
    if (read(file) === content) { log(`unchanged ${file}`); continue; }
    if (dryRun) { log(`would write ${file}`); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    log(`wrote ${file}`);
  }
  if (!global && !dryRun) {
    const projects = readProjects(ctx);
    if (!projects.includes(root)) writeProjects(ctx, [...projects, root]);
  }
  const { cmd, marks } = kiroTerminal(ctx, loadConfig(ctx));
  if (terminal) {
    if (!cmd) throw new Error('Kiro does not use Command Prompt; first run "Terminal: Select Default Profile" in Kiro and select Command Prompt');
    if (changeSettings(ctx, addSetting, dryRun, log)) log('restart Kiro to use the changed terminal');
    else log('unchanged Kiro terminal setting');
  } else if (cmd && !marks) log('Command Prompt in Kiro loses the output of commands longer than one second; fix it with: ktk install -g kiro --terminal');
}

// Rewrites every existing setup with the current content. Keeps the --deny option of each setup.
function refresh(ctx, scriptPath, log) {
  let found = 0;
  for (const root of new Set([ctx.home, ctx.cwd, ...readProjects(ctx)])) {
    const current = read(path.join(root, '.kiro', FILES[0].rel));
    if (current === null || !current.includes(FILES[0].marker)) continue;
    found++;
    const options = { global: root === ctx.home, deny: / hook --deny"/.test(current), dryRun: false };
    try { install({ ...ctx, cwd: root }, scriptPath, options, log); } catch (e) { log(`skipped ${root}: ${e.message}`); }
  }
  if (found === 0) log('no Kiro setup found; run "ktk install -g kiro"');
}

// Removes the ktk files below root. Returns the number of files found.
function removeFrom(root, dryRun, log) {
  let found = 0;
  let removed = false;
  for (const { rel, marker } of FILES) {
    const file = path.join(root, '.kiro', rel);
    const current = read(file);
    if (current === null) continue;
    found++;
    if (!current.includes(marker)) { log(`kept ${file} (not created by ktk)`); continue; }
    if (dryRun) { log(`would remove ${file}`); continue; }
    fs.rmSync(file);
    removed = true;
    log(`removed ${file}`);
    removeIfEmpty(path.dirname(file));
  }
  if (removed) removeIfEmpty(path.join(root, '.kiro'));
  return found;
}

// A missing or unreadable settings file must not stop the removal of the other files.
function removeTerminal(ctx, dryRun, log) {
  try { return changeSettings(ctx, removeSetting, dryRun, log); } catch { return false; }
}

function uninstall(ctx, { global, dryRun }, log) {
  const root = global ? ctx.home : ctx.cwd;
  const found = removeFrom(root, dryRun, log);
  const changed = global && removeTerminal(ctx, dryRun, log);
  if (found === 0 && !changed) log(`nothing to remove in ${path.join(root, '.kiro')}`);
  if (!global && !dryRun) {
    const projects = readProjects(ctx);
    if (projects.includes(root)) writeProjects(ctx, projects.filter((p) => p !== root));
  }
}

function uninstallAll(ctx, { dryRun }, log) {
  for (const root of new Set([ctx.home, ctx.cwd, ...readProjects(ctx)])) removeFrom(root, dryRun, log);
  removeTerminal(ctx, dryRun, log);
  // Delete known files only: KTK_HOME may point to a folder with other content.
  const logs = path.join(ctx.dataDir, 'logs');
  let names = [];
  try { names = fs.readdirSync(logs).filter((n) => /^\d+-[\w-]+\.(log|raw|txt|tree)$/.test(n)); } catch { /* no logs */ }
  const data = [...DATA_FILES.map((n) => path.join(ctx.dataDir, n)), ...names.map((n) => path.join(logs, n))].filter((f) => fs.existsSync(f));
  if (data.length > 0) log(`${dryRun ? 'would remove' : 'removed'} ${data.length} data files in ${ctx.dataDir}`);
  if (!dryRun) {
    for (const file of data) fs.rmSync(file, { force: true });
    removeIfEmpty(logs);
    removeIfEmpty(ctx.dataDir);
  }
  log('to remove the program itself, run: npm uninstall -g kiro-token-killer');
}

module.exports = { install, uninstall, uninstallAll, refresh, hookConfig, STEERING };
