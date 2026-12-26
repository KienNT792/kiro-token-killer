'use strict';
const { clip, limit } = require('./text');

const NOISE_DIRS = ['node_modules', '.git', 'target', 'build', 'dist', '.gradle', '.angular', '__pycache__', '.venv'];
const MAX_LINES = 400;

const isNoise = (p) => p.split(/[\\/]/).some((part) => NOISE_DIRS.includes(part));

// Prints each folder once and its content indented by one space.
// A folder that only contains one folder shares its line: "src/main/java/com/acme/".
function toTree(paths) {
  const root = new Map();
  for (const p of paths) {
    const parts = p.split('/');
    let node = root;
    parts.forEach((part, i) => {
      if (part === '' && i === parts.length - 1) return; // trailing slash of a folder
      if (!node.has(part)) node.set(part, { children: new Map(), folder: false });
      const entry = node.get(part);
      if (i < parts.length - 1) entry.folder = true;
      node = entry.children;
    });
  }
  const out = [];
  const walk = (node, level) => {
    for (const [name, entry] of node) {
      let label = name;
      let { children, folder } = entry;
      while (children.size === 1 && [...children.values()][0].folder) {
        const [[next, only]] = children;
        label += `/${next}`;
        ({ children, folder } = only);
      }
      out.push(`${' '.repeat(level)}${label}${folder ? '/' : ''}`);
      walk(children, level + 1);
    }
  };
  walk(root, 0);
  return out;
}

// Shows a list of paths, as a tree when that is shorter.
function showPaths(list) {
  const paths = list.map((p) => p.replace(/\\/g, '/').replace(/^\.\/(?=.)/, ''));
  const tree = toTree([...paths].sort());
  const isTree = paths.length > 3 && tree.join('\n').length < paths.join('\n').length * 0.9;
  const full = isTree ? tree : paths;
  // Only the start is kept, because the end of a tree is unclear without its parent folders.
  const res = clip(full, limit(full.map(() => true), MAX_LINES, true), 500);
  return { ...res, isTree, count: paths.length };
}

// Filter for commands that print one path per line.
function paths(raw, args, toLines) {
  const lines = toLines(raw).filter(Boolean);
  const messages = lines.filter((l) => /^(find|grep|rg|git|fatal|error|warning|FINDSTR): /.test(l));
  const all = lines.filter((l) => !messages.includes(l));
  const kept = args.some(isNoise) ? all : all.filter((l) => !isNoise(l));
  const res = showPaths(kept);
  const notes = [...messages.slice(0, 10)];
  if (res.isTree) notes.push(`[ktk: ${kept.length} paths as a tree]`);
  if (kept.length < all.length) notes.push(`[ktk: ${all.length - kept.length} paths skipped in build or dependency folders; name the folder to list it]`);
  return { ...res, text: [res.text, ...notes].filter(Boolean).join('\n') };
}

module.exports = { NOISE_DIRS, isNoise, toTree, showPaths, paths };
