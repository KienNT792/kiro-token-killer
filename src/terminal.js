'use strict';
const fs = require('fs');
const path = require('path');

// Kiro learns from invisible marks (OSC 633) when a command starts and ends. Command Prompt does not send them, so
// Kiro reads the output one second after it has sent the command and loses the rest. This prompt sends the marks
// D (command finished), A (prompt starts) and B (prompt ends). ktk sends C (output starts) and D with the exit code.
const PROMPT = '$e]633;D$e\\$e]633;A$e\\$p$g$e]633;B$e\\';
const KEY = 'terminal.integrated.env.windows';
const LINE = `  ${JSON.stringify(KEY)}: ${JSON.stringify({ PROMPT })}`;
const OUTPUT_STARTS = '\x1b]633;C\x07';
const finished = (code) => `\x1b]633;D;${code}\x07`;

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const settingsFile = (ctx) => (ctx.env.APPDATA ? path.join(ctx.env.APPDATA, 'Kiro', 'User', 'settings.json') : null);
const withoutComments = (text) => text.replace(/^\s*\/\/.*$/gm, '');

// Finds out how Kiro runs commands: { cmd, marks }. cmd: in Command Prompt. marks: PROMPT is set in the Kiro settings.
function kiroTerminal(ctx, cfg = {}) {
  const user = withoutComments(settingsFile(ctx) ? read(settingsFile(ctx)) : '');
  const project = withoutComments(read(path.join(ctx.cwd, '.vscode', 'settings.json')));
  const profile = (text) => (/"terminal\.integrated\.defaultProfile\.windows"\s*:\s*"([^"]*)"/.exec(text) || [])[1];
  const name = profile(project) || profile(user) || '';
  const cmd = cfg.shell ? cfg.shell === 'cmd' : /command prompt|\bcmd\b/i.test(name);
  return { cmd, marks: cmd && user.includes(KEY) && user.includes(']633;A'), name: cfg.shell || name };
}

// Is this process running in a terminal with our PROMPT, and does its output go there?
const sendsMarks = (env, isTTY) => Boolean(isTTY) && /\]633;A/.test(env.PROMPT || '') && !env.MSYSTEM;
// Is this process running in Command Prompt inside Kiro without our PROMPT? cmd.exe always sets PROMPT.
const losesOutput = (env, isTTY) => Boolean(isTTY) && env.TERM_PROGRAM === 'kiro' && Boolean(env.PROMPT) && !env.MSYSTEM && !sendsMarks(env, isTTY);

// Adds the setting as one line, so that every other byte of the file stays. Returns the new text, or null when the
// key already exists with another value.
function addSetting(text) {
  if (text.includes(LINE)) return text;
  if (withoutComments(text).includes(`"${KEY}"`)) return null;
  if (!text.trim()) return `{\n${LINE}\n}\n`;
  const start = /^\uFEFF?(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*\{/.exec(text);
  if (!start) return null;
  const rest = text.slice(start[0].length);
  const empty = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*\}/.test(rest);
  return `${start[0]}\n${LINE}${empty ? '' : ','}${/^\r?\n/.test(rest) ? '' : '\n'}${rest}`;
}

function removeSetting(text) {
  const at = text.indexOf(LINE);
  if (at < 0) return text;
  let from = at;
  if (text[from - 1] === '\n') from--;
  const end = at + LINE.length + (text[at + LINE.length] === ',' ? 1 : 0);
  return text.slice(0, from) + text.slice(end);
}

function changeSettings(ctx, change, dryRun, log) {
  const file = settingsFile(ctx);
  if (!file) throw new Error('APPDATA is not set; the Kiro settings were not found');
  const text = read(file);
  const next = change(text);
  if (next === null) {
    throw new Error(`${file} already has "${KEY}"; add this value to it yourself: "PROMPT": ${JSON.stringify(PROMPT)}`);
  }
  if (next === text) return false;
  if (dryRun) { log(`would change ${file}`); return true; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  log(`changed ${file}`);
  return true;
}

module.exports = { PROMPT, KEY, OUTPUT_STARTS, finished, settingsFile, kiroTerminal, sendsMarks, losesOutput, addSetting, removeSetting, changeSettings };
