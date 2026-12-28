'use strict';
// Tasks for the A/B measurement from repositories on this machine. They are described in tasks.json in the
// data folder of the measurement, so that no company code gets into the repository of ktk.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const promptFor = (check) => `"${check}" fails. Find the cause, fix the main code and prove it with that command. Do not change tests, and do not change anything unrelated.`;

// Name of the prepared copy.
function repoKey(folder, setup) {
  const full = path.resolve(folder);
  return `${path.basename(full)}-${crypto.createHash('sha256').update(JSON.stringify([full, setup])).digest('hex').slice(0, 8)}`;
}

function parseTasks(text, file) {
  let list;
  try {
    list = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${e.message}\nWrite paths with / or \\\\, and quotes inside a text as \\"`);
  }
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${file} must contain a list of tasks`);
  const ids = new Set();
  return list.map((t, i) => {
    const fail = (what) => { throw new Error(`${file}: task ${(t && t.id) || i + 1}: ${what}`); };
    const isText = (v) => typeof v === 'string' && v.trim() !== '';
    if (!t || !/^[\w-]+$/.test(t.id || '')) fail('"id" must consist of letters, digits, - and _');
    if (ids.has(t.id)) fail('this id is used twice');
    ids.add(t.id);
    if (!isText(t.folder) || !fs.existsSync(path.join(t.folder, '.git'))) fail('"folder" must be the root folder of a git repository');
    if (!isText(t.check)) fail('"check" must be the command that finds the fault');
    const setup = t.setup === undefined ? [] : t.setup;
    if (!Array.isArray(setup) || !setup.every(isText)) fail('"setup" must be a list of commands');
    if (!Array.isArray(t.edits) || t.edits.length === 0) fail('"edits" must be a list with at least one edit');
    const edits = t.edits.map((e) => {
      if (!e || !isText(e.file) || !isText(e.from) || typeof e.to !== 'string' || e.from === e.to) fail('every edit needs "file", "from" and a different "to"');
      if (path.isAbsolute(e.file) || e.file.split(/[\\/]/).includes('..')) fail(`"${e.file}" must be a path inside the repository`);
      return [e.file, e.from, e.to];
    });
    // Tasks with the same folder and setup share one prepared copy. It keeps its commit until the cache is deleted.
    return { id: t.id, repo: repoKey(t.folder, setup), folder: path.resolve(t.folder), setup, edits, check: t.check, prompt: isText(t.prompt) ? t.prompt : promptFor(t.check) };
  });
}

// Replaces one place in a text file. The text of the edit can use \n for files with Windows line ends.
function edit(full, name, from, to, unique = true) {
  if (!fs.existsSync(full)) throw new Error(`edit does not apply: ${name} does not exist in the last commit`);
  const buffer = fs.readFileSync(full);
  const text = buffer.toString('utf8');
  if (!Buffer.from(text).equals(buffer)) throw new Error(`edit does not apply: ${name} is not a UTF-8 file`);
  const [a, b] = text.includes('\r\n') ? [from, to].map((s) => s.replace(/\r?\n/g, '\r\n')) : [from, to];
  const count = text.split(a).length - 1;
  if (count === 0 || (unique && count > 1)) throw new Error(`edit does not apply: "from" must occur once in ${name}, but occurs ${count} times`);
  fs.writeFileSync(full, text.replace(a, () => b));
}

const isTest = (file) => /(^|\/)(src\/test|tests?|__tests__)\/|\.(spec|test)\.[cm]?[jt]sx?$|(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(file);

module.exports = { parseTasks, repoKey, edit, isTest };
