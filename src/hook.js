'use strict';
const { rewrite } = require('./rewrite');

const SILENT = { code: 0, stdout: '', stderr: '' };

// Pure function: hook payload text in, process result out. log() receives one diagnostic line.
function handleHook(input, { deny, disabled, log }) {
  if (disabled) return SILENT;
  let data;
  try { data = JSON.parse(input.replace(/^\uFEFF/, '')); } catch { log('invalid JSON on stdin'); return SILENT; }
  const toolInput = data && typeof data === 'object' ? data.tool_input : null;
  if (!toolInput || typeof toolInput.command !== 'string') {
    // Field names only, never values.
    log(`no tool_input.command; top=${Object.keys(data || {}).join(',')}; tool_input=${Object.keys(toolInput || {}).join(',')}`);
    return SILENT;
  }
  const command = rewrite(toolInput.command);
  if (command === null) return SILENT;
  if (deny) return { code: 2, stdout: '', stderr: `Run this command instead: ${command}\n` };
  return {
    code: 0,
    stdout: JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...toolInput, command } },
    }),
    stderr: '',
  };
}
module.exports = { handleHook };
