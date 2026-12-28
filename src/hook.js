'use strict';
const path = require('path');
const { rewrite, split } = require('./rewrite');

const SILENT = { code: 0, stdout: '', stderr: '' };
// "cd <folder>;" is PowerShell syntax: cmd.exe takes the whole line as the folder name. "cd" without /d keeps the drive.
const LEADING_CD = /^cd\s+(?:\/d\s+)?("[^"%\r\n]+"|[^\s"&|;%<>^()]+)\s*(?:;|&&)\s*(?=\S)/i;
const isCd = (part) => /^\s*cd\s/i.test(part);

// Kiro runs a command with "cwd" as 'cd "<cwd>" ; <command>', which fails in cmd.exe. The folder is moved into the command.
function moveFolder(command, toolInput, root) {
  const cwd = toolInput.cwd;
  if (typeof cwd !== 'string' || !cwd.trim()) return { command, input: toolInput };
  if (/["%\r\n]/.test(cwd)) return { command, input: toolInput };
  const folder = path.win32.isAbsolute(cwd) || !root ? cwd : path.win32.resolve(root, cwd);
  const { cwd: _, ...input } = toolInput;
  if (/^cd \/d "?[a-z]:[\\/]/i.test(command)) return { command, input };
  return { command: `cd /d "${folder}" && ${command}`, input };
}

// ktk itself reports start and end of a command. Everything else, and several commands in one line, are put between
// "ktk mark" and "ktk done". The text %^errorlevel% becomes the exit code of the command, because "call" reads it again.
const END = ' & call ktk done %^errorlevel%';
function addMarks(command) {
  if (/^ktk mark\b/.test(command) || /[\r\n]/.test(command)) return command;
  const parts = split(command);
  // After "for" and "if", the added text would belong to their body.
  const end = /(^|[&|(])\s*(for|if)\s/i.test(command) || /\^$/.test(command) ? '' : END;
  if (!parts) return `ktk mark & ${command}${end}`;
  const main = parts.filter((p, i) => i % 2 === 0 && p.trim() && !isCd(p));
  if (main.length === 1 && /^\s*ktk\s/.test(main[0]) && !isCd(parts[parts.length - 1])) return command;
  return `ktk mark & ${parts.map((p, i) => (i % 2 === 0 ? p.replace(/^(\s*)ktk (?!--part )/, '$1ktk --part ') : p)).join('')}${end}`;
}

// Pure function: hook payload text in, process result out. log() receives one diagnostic line.
// terminal(folder) returns { cmd, marks }, see terminal.js.
function handleHook(input, { deny, disabled, log, terminal = () => ({}) }) {
  if (disabled) return SILENT;
  let data;
  try { data = JSON.parse(input.replace(/^\uFEFF/, '')); } catch { log('invalid JSON on stdin'); return SILENT; }
  const toolInput = data && typeof data === 'object' ? data.tool_input : null;
  if (!toolInput || typeof toolInput.command !== 'string') {
    // Field names only, never values.
    log(`no tool_input.command; top=${Object.keys(data || {}).join(',')}; tool_input=${Object.keys(toolInput || {}).join(',')}`);
    return SILENT;
  }
  const original = toolInput.command;
  if (deny) {
    const other = rewrite(original);
    return other === null ? SILENT : { code: 2, stdout: '', stderr: `Run this command instead: ${other}\n` };
  }
  const root = typeof data.cwd === 'string' ? data.cwd : '';
  const { cmd, marks } = terminal(root);
  let next = { command: cmd ? original.trim().replace(LEADING_CD, 'cd /d $1 && ') : original, input: toolInput };
  next.command = rewrite(next.command) || next.command;
  if (cmd && next.command.trim()) {
    next = moveFolder(next.command, toolInput, root);
    if (marks && toolInput.run_in_background !== true) next.command = addMarks(next.command);
  }
  if (next.input === toolInput && next.command === (cmd ? original.trim() : original)) return SILENT;
  return {
    code: 0,
    stdout: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...next.input, command: next.command } },
    }),
    stderr: '',
  };
}
module.exports = { handleHook };
