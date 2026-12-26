---
inclusion: always
---
# Rules for developing Kiro Token Killer

- The shell is cmd.exe on Windows. Use cmd syntax. Never run powershell, pwsh or .ps1 files: company policy blocks them.
- JavaScript, CommonJS, Node.js 18 or later. Start every `.js` file with `'use strict';`.
- Use only Node built-in modules. Never run `npm install`. Never add dependencies.
- Use only APIs that exist in Node.js 18.
- The files in `.kiro/specs/kiro-token-killer` are final. Do not change `requirements.md`, `design.md` or `vectors.json`. In `tasks.md` change only the task status.
- Where the design says "Copy exactly", copy the code character by character, including regular expressions and the characters `…`, `✓`, `✔`, `√` and `━`.
- Save all files as UTF-8 without BOM.
- Never change `test/vectors.json` or an expected test value to make a test pass.
- Do not open `test/vectors.json` as a whole. Read a single failing item with `node -e`.
- Create only the files listed in the current task. Do not add features, options or refactorings that the spec does not mention.
- All decisions are in the section "Fixed Decisions" of `requirements.md`. Do not ask the user about them.
