'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REINSTALL = 'download the new version, run "npm install -g ." in its folder, then "ktk update --refresh"';

// Runs one git command in root and returns its trimmed output. Throws with the git message on failure.
function runGit(git, root, args) {
  const res = spawnSync(git, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (res.error) throw new Error(`git ${args[0]} failed: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args[0]} failed: ${res.stderr.trim() || `exit code ${res.status}`}`);
  return res.stdout.trim();
}

// Updates the git clone in root with a fast-forward. Returns true when files changed.
function updateClone(git, root, { check }, log) {
  if (!fs.existsSync(path.join(root, '.git'))) throw new Error(`${root} is not a git clone; ${REINSTALL}`);
  const run = (...args) => runGit(git, root, args);
  const versionAt = (rev) => JSON.parse(run('show', `${rev}:package.json`));
  run('fetch', '--quiet');
  const target = run('rev-parse', '@{upstream}');
  const behind = Number(run('rev-list', '--count', `HEAD..${target}`));
  const current = versionAt('HEAD');
  if (behind === 0) { log(`ktk ${current.version} is up to date`); return false; }
  const next = versionAt(target);
  log(`${check ? 'update available' : 'updating'}: ${current.version} -> ${next.version}, ${behind} new commits`);
  log(run('log', '--format=  %h %s', '--max-count=20', `HEAD..${target}`));
  if (check) return false;
  const needed = Number(/\d+/.exec(next.engines.node)[0]);
  if (Number(process.versions.node.split('.')[0]) < needed) throw new Error(`the new version needs Node.js ${needed} or later; nothing was changed`);
  if (run('status', '--porcelain', '--untracked-files=no')) throw new Error(`${root} has local changes; nothing was changed`);
  if (run('rev-list', '--count', `${target}..HEAD`) !== '0') throw new Error(`${root} has local commits; nothing was changed`);
  run('merge', '--ff-only', '--quiet', target);
  log(`updated to ${next.version}`);
  return true;
}

module.exports = { updateClone };
