'use strict';
const fs = require('fs');
const path = require('path');
const { toLines, finish } = require('./text');
const { NOISE_DIRS } = require('./filters');

function tree(cwd, args) {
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
      if (out.length > 1000) return;
      const isDir = e.isDirectory();
      if (isDir && NOISE_DIRS.includes(e.name)) { hidden.add(e.name); continue; }
      out.push(`${'  '.repeat(level)}${e.name}${isDir ? '/' : ''}`);
      if (isDir && level < depth) walk(path.join(dir, e.name), level + 1);
    }
  };
  walk(base, 1);
  let { text } = finish(out, 200);
  if (hidden.size) text += `\n[ktk: hidden folders: ${[...hidden].sort().join(', ')}]`;
  return { rawBytes: Buffer.byteLength(out.join('\n')), text };
}

// Windows tools often save UTF-16. Returns null for binary data.
function decode(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  if (data[0] === 0xfe && data[1] === 0xff) return Buffer.from(data.subarray(2, 2 + 2 * Math.floor((data.length - 2) / 2))).swap16().toString('utf16le');
  if (data.subarray(0, 8000).includes(0)) return null;
  return data.toString('utf8').replace(/^\uFEFF/, '');
}

function cat(cwd, args) {
  if (args.length !== 1) throw new Error('usage: ktk cat <file>');
  let data;
  try { data = fs.readFileSync(path.resolve(cwd, args[0])); } catch (e) { throw new Error(`cannot read ${args[0]}: ${e.code}`); }
  const text = decode(data);
  if (text === null) return { rawBytes: data.length, text: `[binary file, ${data.length} bytes]` };
  const lines = toLines(text);
  if (lines[lines.length - 1] === '') lines.pop();
  const res = finish(lines, 400, 500, true);
  if (res.truncated) res.text += `\n[ktk: shortened; the file has ${lines.length} lines, read it directly for the rest]`;
  return { rawBytes: data.length, text: res.text };
}
module.exports = { tree, cat };
