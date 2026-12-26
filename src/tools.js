'use strict';
const path = require('path');
const { isFile, readJson, which, unixTool } = require('./context');
const { findMaven, buildEnv } = require('./java');

const need = (exe, name) => { if (!exe) throw new Error(`${name} not found; run "ktk doctor"`); return exe; };

function createTools(ctx, cfg) {
  const nodeBin = (name) => {
    for (let dir = ctx.cwd; ; dir = path.dirname(dir)) {
      const hit = which(ctx, name, [path.join(dir, 'node_modules', '.bin')]);
      if (hit) return hit;
      if (path.dirname(dir) === dir) return which(ctx, name);
    }
  };
  const python = () => {
    const venvs = [path.join(ctx.cwd, '.venv'), path.join(ctx.cwd, 'venv'), ctx.env.VIRTUAL_ENV].filter(Boolean);
    return need(which(ctx, 'python', venvs.map((v) => path.join(v, 'Scripts'))) || which(ctx, 'python') || which(ctx, 'py'), 'python');
  };
  const gradle = () => {
    const wrapper = path.join(ctx.cwd, 'gradlew.bat');
    return isFile(wrapper) ? wrapper : need(which(ctx, 'gradle'), 'gradle');
  };
  return {
    path: (name) => need(which(ctx, name), name),
    unix: (name) => need(unixTool(ctx, name), `${name} (Git for Windows)`),
    maven: () => need(findMaven(ctx, cfg), 'Maven').exe,
    mavenSettings: cfg.maven.settings || null,
    buildEnv: (tool) => buildEnv(ctx, cfg, tool),
    npmScript: (name, prefix = '') => String((readJson(path.resolve(ctx.cwd, prefix, 'package.json')).scripts || {})[name] || ''),
    nodeBin, python, gradle,
  };
}
module.exports = { createTools };
