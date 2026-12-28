'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function createContext(overrides = {}) {
  const env = overrides.env || process.env;
  const home = overrides.home || os.homedir();
  return { env, home, cwd: process.cwd(), dataDir: env.KTK_HOME || path.join(home, '.ktk'), ...overrides };
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function subdirs(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.map((n) => path.join(dir, n)).filter(isDir)
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return {}; }
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('not a JSON object');
    return value;
  } catch (e) {
    process.stderr.write(`ktk: ignoring ${file}: ${e.message}\n`);
    return {};
  }
}

function loadConfig(ctx) {
  const user = readJson(path.join(ctx.dataDir, 'config.json'));
  const project = readJson(path.join(ctx.cwd, '.ktk.json'));
  const java = Number(project.java || user.java) || null;
  let mode = project.mode || user.mode || 'filter';
  if (!['filter', 'mask-only'].includes(mode)) {
    process.stderr.write(`ktk: ignoring mode "${mode}"; use "filter" or "mask-only"\n`);
    mode = 'filter';
  }
  const shell = ['cmd', 'other'].includes(user.shell) ? user.shell : null;
  return { java, mode, shell, maven: user.maven || {}, jdks: user.jdks || {} };
}

const pathDirs = (ctx) => (ctx.env.PATH || ctx.env.Path || '').split(path.delimiter)
  .map((d) => d.replace(/"/g, '').trim())
  .filter((d) => d && path.isAbsolute(d) && !/[\\/]Microsoft[\\/]WindowsApps[\\/]?$/i.test(d));

function which(ctx, name, dirs = pathDirs(ctx)) {
  for (const dir of dirs) {
    for (const ext of ['.exe', '.cmd', '.bat']) {
      const full = path.join(dir, name + ext);
      if (isFile(full)) return full;
    }
  }
  return null;
}

function gitRoot(ctx) {
  const git = which(ctx, 'git');
  const guesses = [
    git && path.resolve(git, '..', '..'),
    git && path.resolve(git, '..', '..', '..'),
    ctx.env.ProgramFiles && path.join(ctx.env.ProgramFiles, 'Git'),
    ctx.env.LOCALAPPDATA && path.join(ctx.env.LOCALAPPDATA, 'Programs', 'Git'),
  ];
  return guesses.find((g) => g && isDir(path.join(g, 'usr', 'bin'))) || null;
}

function unixTool(ctx, name) {
  const root = gitRoot(ctx);
  return root ? which(ctx, name, [path.join(root, 'usr', 'bin')]) : null;
}

module.exports = { createContext, isFile, isDir, subdirs, readJson, loadConfig, which, gitRoot, unixTool };
