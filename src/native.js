'use strict';
const fs = require('fs');
const path = require('path');
const { toLines, finish, clip, limit } = require('./text');
const { NOISE_DIRS, isNoise, showPaths } = require('./paths');

// Name of the only entry when it is a normal folder, otherwise null.
function onlyFolder(dir) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return entries.length === 1 && entries[0].isDirectory() && !NOISE_DIRS.includes(entries[0].name) ? entries[0].name : null;
  } catch { return null; }
}

// all: print everything, used in the mode "mask-only".
function tree(cwd, args, mask, all = false) {
  const hasDepth = args[0] === '-L';
  const depth = hasDepth ? Number(args[1]) : 3;
  const root = (hasDepth ? args[2] : args[0]) || '.';
  const base = path.resolve(cwd, root);
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) throw new Error(`not a directory: ${root}`);
  const out = [root];
  const hidden = new Set();
  const walk = (dir, level) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (out.length > 5000) return;
      const isDir = e.isDirectory();
      if (isDir && NOISE_DIRS.includes(e.name)) { hidden.add(e.name); continue; }
      let label = e.name;
      let target = path.join(dir, e.name);
      // A folder that only contains one folder shares its line and does not count as a level.
      for (let only = isDir && onlyFolder(target); only; only = onlyFolder(target)) {
        label += `/${only}`;
        target = path.join(target, only);
      }
      out.push(`${'  '.repeat(level)}${label}${isDir ? '/' : ''}`);
      if (isDir && level < depth) walk(target, level + 1);
    }
  };
  walk(base, 1);
  const res = finish(out, all ? Infinity : 400);
  if (hidden.size) res.text += `\n[ktk: hidden folders: ${[...hidden].sort().join(', ')}]`;
  return { ...res, isTree: true, code: 0, rawBytes: Buffer.byteLength(out.join('\n')) };
}

const isSwitch = (arg) => /^(\/(s|b|a|a:?-d))+$/i.test(arg);

// "dir /s /b [folder\\][pattern]": lists matching files below a folder. Same names as cmd.exe, shorter output.
function dir(cwd, args, mask, all = false) {
  const target = args.find((a) => !isSwitch(a)) || '.';
  const filesOnly = args.some((a) => /-d/i.test(a) && isSwitch(a));
  const full = path.resolve(cwd, target.replace(/\\/g, path.sep));
  const isFolder = fs.existsSync(full) && fs.statSync(full).isDirectory();
  const base = isFolder ? full : path.dirname(full);
  const pattern = isFolder || path.basename(full) === '*.*' ? '*' : path.basename(full);
  const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  const found = [];
  const showNoise = all || isNoise(target);
  const hidden = new Set();
  const walk = (folder) => {
    let entries;
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (found.length >= 50000) return;
      const isDir = e.isDirectory();
      if (isDir && !showNoise && NOISE_DIRS.includes(e.name)) { hidden.add(e.name); continue; }
      const file = path.join(folder, e.name);
      if (regex.test(e.name) && !(isDir && filesOnly)) found.push(isDir ? `${file}${path.sep}` : file);
      if (isDir) walk(file);
    }
  };
  walk(base);
  const inside = base === cwd || base.startsWith(cwd + path.sep);
  if (all && found.length) return { text: found.join('\n'), code: 0, rawBytes: Buffer.byteLength(found.join('\r\n')) };
  const res = showPaths(found.map((f) => (inside ? f.slice(cwd.length + 1) : f)));
  const notes = [];
  if (found.length === 0) notes.push('File Not Found');
  if (res.isTree) notes.push(`[ktk: ${found.length} paths as a tree]`);
  if (hidden.size) notes.push(`[ktk: skipped folders: ${[...hidden].sort().join(', ')}]`);
  return {
    ...res, text: [res.text, ...notes].filter(Boolean).join('\n'),
    code: found.length > 0 ? 0 : 1, rawBytes: Buffer.byteLength(found.join('\r\n')),
  };
}

// Windows tools often save UTF-16. Returns null for binary data.
function decode(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  if (data[0] === 0xfe && data[1] === 0xff) return Buffer.from(data.subarray(2, 2 + 2 * Math.floor((data.length - 2) / 2))).swap16().toString('utf16le');
  if (data.subarray(0, 8000).includes(0)) return null;
  return data.toString('utf8').replace(/^\uFEFF/, '');
}

const PAGE = 400;

// "121-640" -> [121, 640], "121" -> [121, last]. Returns null when the text is not a range.
function parseRange(text, last) {
  const m = /^(\d+)(?:-(\d+))?$/.exec(text || '');
  if (!m) return null;
  const from = Math.max(1, Number(m[1]));
  return [from, Math.min(last, m[2] ? Number(m[2]) : last)];
}

// Prints at most PAGE lines of a range. command(from, to) builds the command for the next page.
function page(lines, range, command) {
  const [from, wanted] = range;
  if (from > lines.length || wanted < from) throw new Error(`no such lines; there are ${lines.length} lines`);
  const to = Math.min(wanted, from + PAGE - 1);
  const text = lines.slice(from - 1, to).map((l) => (l.length > 2000 ? `${l.slice(0, 2000)}…` : l)).join('\n');
  const next = to < wanted ? `; next: ${command(to + 1, wanted)}` : '';
  return `${text}\n[ktk: lines ${from}-${to} of ${lines.length}${next}]`;
}

// mask runs on the whole file, because a private key spans several lines.
function cat(cwd, args, mask = (t) => t, all = false) {
  const usage = 'usage: ktk cat <file> [<from>-<to>]';
  if (args.length < 1 || args.length > 2) throw new Error(usage);
  let data;
  try { data = fs.readFileSync(path.resolve(cwd, args[0])); } catch (e) { throw new Error(`cannot read ${args[0]}: ${e.code}`); }
  const content = decode(data);
  if (content === null) return { rawBytes: data.length, code: 0, text: `[binary file, ${data.length} bytes]` };
  const lines = toLines(mask(content));
  if (lines[lines.length - 1] === '') lines.pop();
  const command = (from, to) => `ktk cat ${/\s/.test(args[0]) ? `"${args[0]}"` : args[0]} ${from}-${to}`;
  if (args.length === 2) {
    const range = parseRange(args[1], lines.length);
    if (!range) throw new Error(usage);
    return { rawBytes: 0, code: 0, text: page(lines, range, command) };
  }
  // Reads from the start, like a file viewer: the rest follows on the next page.
  let { text, hidden } = clip(lines, limit(lines.map(() => true), all ? Infinity : PAGE, true), all ? Infinity : 2000);
  if (hidden.length > 0) text += `\n[ktk: lines ${hidden[0][0]}-${hidden[0][1]} of ${lines.length} hidden; show them: ${command(...hidden[0])}]`;
  return { rawBytes: data.length, code: 0, text };
}
module.exports = { tree, dir, cat, isSwitch, parseRange, page };
