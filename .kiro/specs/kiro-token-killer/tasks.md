# Implementation Plan: Kiro Token Killer

## Overview

Build the modules from the design in dependency order. Every task creates its own files only. "Copy exactly" and "steps" refer to the section of the same file name in `design.md`.

Rules for every task:

1. Read the design section named in the task before writing code.
2. Create only the files listed under **Files**.
3. Run the command under **Done when**. The task is complete only when it exits with code 0.
4. If a test fails, change the source file, never `test/vectors.json` or an expected value.
5. If the same test still fails after three attempts, stop and report the test name, the expected value and the actual value.

## Tasks

- [x] 1. Set up the project
  - [x] 1.1 Create the package and copy the Vectors
    - **Files:** `package.json`, `bin/ktk.js`, `test/vectors.json`
    - Copy `package.json` and `bin/ktk.js` exactly from the design
    - Create the folder `test`, then run `copy .kiro\specs\kiro-token-killer\vectors.json test\vectors.json`. Do not retype the file
    - **Done when:** `node -e "const v=require('./test/vectors.json');if(v.rewrite.length!==139||v.filters.length!==50)process.exit(1)"`
    - _Requirements: 1.5, 6.5, 8.4_

- [x] 2. Build the independent modules
  - [x] 2.1 Implement `src/text.js`
    - **Files:** `src/text.js`, `test/text.test.js`
    - Copy the file exactly
    - Test `clean`: `'\x1b[31ma\x1b[0m\r\nb'` gives `'a\nb'`, and `'10%\r20%\rdone'` gives `'done'`
    - Test `finish`: `['a ', '', '', 'b', '']` with limit 10 gives text `'a\n\nb'`, not truncated. The same input with `verbatim` true gives `'a \n\n\nb'`
    - Test `finish`: 10 lines `l0` to `l9` with limit 5 give `l0`, `l1`, `l2`, `… lines 4-8 hidden …`, `l8`, `l9`, truncated
    - Test `finish`: `['abcdef']` with limit 5 and width 3 gives `'abc…'`, truncated
    - **Done when:** `node --test test/text.test.js`
    - _Requirements: 5.4, 9.4_
  - [x] 2.2 Implement `src/rewrite.js`
    - **Files:** `src/rewrite.js`, `test/rewrite.test.js`
    - Copy the file exactly
    - Test every item of the Vectors section `rewrite`
    - Test that `rewrite(undefined)` returns `null`
    - **Done when:** `node --test test/rewrite.test.js`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 2.3 Implement `src/spawn.js`
    - **Files:** `src/spawn.js`, `test/spawn.test.js`
    - Copy the code exactly and export `cmdLine`, `launch`, `Collector`
    - Test every item of the Vectors section `cmdLine`
    - Test `new Collector(4)` with the Buffers `aaaa`, `bbbb`, `cccc`, `dddd`: `toBuffer().toString()` is `'aaaa\n[ktk: 8 bytes dropped]\ndddd'`
    - **Done when:** `node --test test/spawn.test.js`
    - _Requirements: 4.1, 4.2, 4.3, 5.7_
  - [x] 2.4 Implement `src/context.js`
    - **Files:** `src/context.js`, `test/context.test.js`
    - Follow the function table in the design
    - Test `which`: a PATH with a folder ending in `Microsoft\WindowsApps` that contains `python.exe` gives `null` for `python`. A folder with `npm` and `npm.cmd` gives `npm.cmd`. A relative PATH entry is ignored
    - Test `gitRoot` and `unixTool` with a temp folder that contains `cmd\git.exe` and `usr\bin\ls.exe`
    - Test `loadConfig`: user file `{"java":17,"maven":{"settings":"s"}}` with a leading `\uFEFF` and project file `{"java":"8","maven":{"home":"evil"}}` give `{ java: 8, mode: 'filter', shell: null, maven: { settings: 's' }, jdks: {} }`. With `"mode":"mask-only"` in the project file the mode is `mask-only`, with `"mode":"off"` it is `filter`
    - Test `readJson`: a file with the text `{bad` gives `{}`
    - **Done when:** `node --test test/context.test.js`
    - _Requirements: 4.4, 10.1, 10.2, 10.3_
  - [x] 2.5 Implement `src/store.js`
    - **Files:** `src/store.js`, `test/store.test.js`
    - Copy the file exactly
    - Test `saveOutput(ctx, { lines, isTree, raw })`: lines and raw create two files, lines only or raw only create one. `readOutput` returns them, returns `{ text: null }` for a missing raw output, and `null` for the id `..`
    - Test: saving the same content twice gives the same id and one file
    - Test the limits: after 53 different saves, 50 outputs are left. `pruneOutputs(ctx, now, maxBytes)` with a small `maxBytes` keeps at least the newest. With `now` 25 hours later it deletes all. A file `notes.md` in the folder `logs` is never deleted
    - Test: when `dataDir` is the path of an existing file, `saveOutput` returns `null` and `recordStats` does not throw
    - Test: `readStats` returns recorded entries and skips a line with the text `{bad`
    - **Done when:** `node --test test/store.test.js`
    - _Requirements: 5.4, 5.6, 5.12, 5.13, 12.2, 12.6, 14.9_
  - [x] 2.6 Implement `src/terminal.js`
    - **Files:** `src/terminal.js`, `test/terminal.test.js`
    - Copy the file exactly
    - Test `addSetting` and `removeSetting` with `{}`, with other settings, with CRLF, with a byte order mark and with comments: the other text stays, and adding twice changes nothing. A different value under the same key gives `null`
    - Test `kiroTerminal` with the profile in the user settings, in `.vscode/settings.json` and with `shell` in the configuration
    - Test `sendsMarks` and `losesOutput` with and without a terminal, with `$P$G` as prompt, and with `MSYSTEM` (Git Bash)
    - **Done when:** `node --test test/terminal.test.js`. The test of the option `--terminal` follows in task 6.2
    - _Requirements: 15.3, 15.7, 15.8_
  - [x] 2.7 Implement `src/update.js`
    - **Files:** `src/update.js`, `test/update.test.js`
    - Copy the code exactly and export `updateClone`
    - In the tests, create an origin with `git init -b main` in a temp folder, commit a `package.json` with `version` and `engines.node`, and clone it. Pass `-c user.name=t -c user.email=t@example.com` to every `git commit`. Never use the network
    - Test: a current clone logs `is up to date`. After a new commit with version 1.1.0 in the origin, `check` true logs `update available: 1.0.0 -> 1.1.0` and changes nothing, `check` false changes the clone to 1.1.0 and returns true
    - Test errors: a changed `package.json` gives `local changes`, a local commit gives `local commits`, `engines.node` `>=99` gives `needs Node.js 99`, a folder without `.git` gives `not a git clone`, a deleted origin gives `git fetch failed`. The clone is unchanged each time
    - **Done when:** `node --test test/update.test.js`
    - _Requirements: 13.1, 13.2, 13.3, 13.4_
  - [x] 2.8 Implement `src/mask.js`
    - **Files:** `src/mask.js`, `test/mask.test.js`
    - Copy the file exactly
    - In the tests, a context is `{ env, cwd, dataDir }` with two new temp folders
    - Test every item of the Vectors section `mask`. Test that masking each result again changes nothing
    - Test a file `.env.local` with `export API_KEY="k-77-demo"` and `MODE=production`: `call k-77-demo in production` gives `call [MASKED:secret] in production`
    - Test `withNotice`: two masked passwords and one phone number add the line `[ktk: masked phone x1, password x2]`. A text without masked values is unchanged
    - Test `masking.json` with `{"keys":{"internal":["ref code"]},"patterns":[{"type":"employee","regex":"EMP\\d{5}"}]}`: both rules work together with the built-in ones
    - Test that `createMasker` throws an error that contains `masking.json` for `{bad`, for a `keys` value that is not a list, and for a pattern that is invalid, matches empty text, or has no `regex` or `type`
    - Test `LineMasker` with single bytes as chunks: a private key over several lines becomes one line `[MASKED:secret]`
    - **Done when:** `node --test test/mask.test.js`
    - _Requirements: 14.1, 14.3, 14.4, 14.5, 14.6_
  - [x] 2.9 Implement `src/setup.js`
    - **Files:** `src/setup.js`, `test/setup.test.js`
    - Follow the design. Copy the steering text and the marked code exactly
    - In the tests, a context is `{ env: {}, home, cwd, dataDir }`. `home` and `cwd` are two new temp folders, `dataDir` is `<home>\.ktk`. Never use the real home folder. `scriptPath` is `C:\\k\\bin\\ktk.js`
    - Test `install` for a project: `dryRun` logs two `would write` lines and creates neither `.kiro` nor `dataDir`. The first call logs two `wrote` lines, the second call two `unchanged` lines
    - Test the parsed hook file: `hooks[0].action.command` is `node "C:/k/bin/ktk.js" hook`. `hookConfig(scriptPath, true)` gives `node "C:/k/bin/ktk.js" hook --deny`
    - Test `global`: `install` writes to `home` and not to `cwd`. `uninstall` with `global` removes both files and keeps another file in `.kiro\steering`. A second `uninstall` logs a line that starts with `nothing to remove`
    - Test a file `.kiro\steering\ktk.md` with the text `mine`: `install` throws an error that contains `not created by ktk` and writes no hook file. `uninstall` logs a line that starts with `kept` and keeps the file
    - Test `uninstallAll` called from a third folder after installs in two projects and globally: all hook files are gone. A file `keep.txt` in `dataDir` is kept. The last log line contains `npm uninstall -g kiro-token-killer`
    - Test `refresh`: after a global install with `deny` and a project install, `refresh` with the script path `D:\\new\\bin\\ktk.js` writes the new path to both hook files and keeps `--deny` only in the global one. Without any setup it logs a line that starts with `no Kiro setup found`
    - Test that a `projects.json` with the text `{bad` is ignored
    - **Done when:** `node --test test/setup.test.js`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.6, 11.7, 11.8, 11.9, 11.10, 13.5, 14.10_

- [x] 3. Build the modules that use the first group
  - [x] 3.1 Implement `src/paths.js` and `src/filters.js`
    - **Files:** `src/paths.js`, `src/filters.js`, `test/filters.test.js`
    - Copy both files exactly
    - Test every item of the Vectors section `filters`
    - **Done when:** `node --test test/filters.test.js`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 5.8, 8.6, 9.1, 9.3, 9.4, 9.5, 9.6, 9.9, 9.12, 9.13_
  - [x] 3.2 Implement `src/java.js`
    - **Files:** `src/java.js`, `test/java.test.js`
    - Copy the constants and `majorVersion` exactly, then follow the function table
    - Test every item of the Vectors sections `majorVersion` and `javaVersion`
    - In the tests, a fake JDK is a folder with an empty file `bin\javac.exe` and a file `release` with the text `JAVA_VERSION="<version>"`
    - Test `findJdks`: `.jdks\temurin-17.0.2` and `.jdks\temurin-17.0.10` in the home folder give `17.0.10`
    - Test `requiredJava`: a module with `pom.xml` `<project/>` below a parent with `<java.version>17</java.version>` gives 17
    - Test `javaEnv` with that parent project and the JDKs above: `maven` without `JAVA_HOME` gives the 17.0.10 folder. `maven` with `JAVA_HOME` set to the 17.0.2 folder gives `{}`. `gradle` with `JAVA_HOME` set to `x` gives `{}`. `gradle` with `JAVA_HOME` set to `x` and `cfg.java` 17 gives the 17.0.10 folder
    - Test `buildEnv` with `MAVEN_OPTS` `-Xmx1g`: for `maven`, `MAVEN_OPTS` contains `-Dsun.stdout.encoding=UTF-8` and ends with ` -Xmx1g`
    - Test `findMaven`: with `JetBrains\IntelliJ IDEA 2024.3` and `JetBrains\IntelliJ IDEA 2025.1` below `ProgramFiles`, both with `plugins\maven\lib\maven3\bin\mvn.cmd`, the result is the 2025.1 file with source `IntelliJ`. A `maven.home` without `bin\mvn.cmd` throws
    - **Done when:** `node --test test/java.test.js`
    - _Requirements: 6.10, 7.1, 7.3, 7.4, 7.5, 7.6, 10.4_
  - [x] 3.3 Implement `src/hook.js`
    - **Files:** `src/hook.js`, `test/hook.test.js`
    - Copy the code exactly and export `handleHook`
    - Test every item of the Vectors section `hook`. Also check that no log text contains `SECRET`
    - Test: with `disabled` true, the input `{"tool_input":{"command":"git status"}}` gives code 0 and empty stdout
    - **Done when:** `node --test test/hook.test.js`
    - Test every item of the Vectors section `terminal`, and that a second run on the result changes nothing
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 10.5, 15.1, 15.2, 15.4, 15.5, 15.6_
  - [x] 3.4 Implement `src/plan.js`
    - **Files:** `src/plan.js`, `test/plan.test.js`
    - Copy the file exactly
    - Test every item of the Vectors section `plan` with `stubTools(item.scripts)`
    - Test `plan('tsc', ['--noEmit'], tools)` with `nodeBin` returning `null`: `exe` is the path for `npx` and args are `tsc`, `--noEmit`
    - Test that `plan('foo', [], stubTools())` throws an error that contains `unsupported command`
    - **Done when:** `node --test test/plan.test.js`
    - _Requirements: 6.10, 7.2, 8.1, 8.3, 8.4, 8.5, 9.1, 9.2, 9.8, 9.11_

- [x] 4. Checkpoint: all tests pass
  - Run `npm test`. If a test fails, fix the source file and run it again. Do not continue with failing tests

- [x] 5. Build the last supporting modules
  - [x] 5.1 Implement `src/native.js`
    - **Files:** `src/native.js`, `test/native.test.js`
    - Copy the file exactly
    - Use a temp folder with `src\a.js` (text `a\n\n\nb\n`), `node_modules\x\y.js` and `z.bin` (text `a\0b`)
    - Test `tree(dir, []).text`: `.\n  src/\n    a.js\n  z.bin\n[ktk: hidden folders: node_modules]`, where `\n` is a line break
    - Test `tree(dir, ['-L', '1', 'src']).text`: `src\n  a.js`. A missing folder throws
    - Test `cat(dir, ['src/a.js']).text`: `a\n\n\nb`. `z.bin` gives `[binary file, 3 bytes]`. A missing file throws an error that contains `ENOENT`
    - Test `cat` with the text `đơn hàng` saved as UTF-16 LE, UTF-16 BE and UTF-8, each with a byte order mark: the output is `đơn hàng`
    - Test `cat` with a file of 450 lines: the last output line is `[ktk: lines 401-450 of 450 hidden; show them: ktk cat f 401-450]` for the file name `f`
    - Test `cat(dir, ['f', '3-4'])`: prints lines 3 and 4 and `[ktk: lines 3-4 of 450]`
    - Test `dir`: with three `.java` files in `src/main/java/com/acme/a`, two in `src/main/java/com/acme/b` and one in `target`, `dir(root, ['/s', '/b', '*.java'])` returns code 0, prints `src/main/java/com/acme/` exactly once and ends with `[ktk: skipped folders: target]`. A pattern without match returns code 1 and `File Not Found`
    - **Done when:** `node --test test/native.test.js`
    - _Requirements: 9.6, 9.7, 9.10, 9.12, 9.14_
  - [x] 5.2 Implement `src/tools.js`
    - **Files:** `src/tools.js`, `test/tools.test.js`
    - Follow the member table
    - Test `python()`: `.venv\Scripts\python.exe` in `cwd` wins over `python.exe` on PATH
    - Test `nodeBin('ng')`: with `cwd` `<root>\a\b` and `<root>\node_modules\.bin\ng.cmd`, that file is found
    - Test `gradle()`: `gradlew.bat` in `cwd` wins over `gradle.bat` on PATH
    - Test `path('nope')`: throws `nope not found; run "ktk doctor"`
    - Test `npmScript('build')`: returns the script text, and `''` without `package.json`. `npmScript('build', 'web')` reads `web\package.json`. `nodeBin` returns `null` for a missing tool
    - **Done when:** `node --test test/tools.test.js`
    - _Requirements: 4.4, 4.5, 7.2, 8.2_
  - [x] 5.3 Implement `src/report.js`
    - **Files:** `src/report.js`, `test/report.test.js`
    - Follow the tables in the design
    - Test `doctorLines` with an empty environment: 18 lines, the line for `git` ends with `NOT FOUND`
    - Test `gainLines`: without data `['no data yet']`. With `mvn` 4000 raw and 400 out bytes, and `git` 400 raw and 400 out bytes: 4 rows, order header, `git`, `mvn`, `TOTAL`. The `mvn` row ends with `90%`, the `TOTAL` row ends with `82%`
    - Test `recoveryLines`: a shortened `mvn` run, the same key one minute later, a shortened `git` run and one `show` give 3 commands, 2 shortened outputs and 2 fetched again. Without data `['no data yet']`
    - **Done when:** `node --test test/report.test.js`
    - _Requirements: 12.1, 12.3, 12.4, 12.7_

- [x] 6. Connect everything
  - [x] 6.1 Implement `src/run.js`
    - **Files:** `src/run.js`, `test/run.test.js`
    - Copy the file exactly
    - Test `compose(raw, code, filter, args, save)` with `save` returning `k7f3`:
      - `'  \n'`, 1, `generic`, `[]` gives `''`
      - 200 lines `[INFO] xxxx`, 0, `maven`, `['test']` gives `ok`
      - `'[INFO] x\n'`, 0, `maven`, `['test']` gives `[INFO] x`, because short output is not filtered
      - `'boom\n'`, 1, `generic`, `[]` gives `boom`
      - 200 lines `PASS aaaa` and `boom`, 1, `jsTest`, `[]` gives `boom`, line break, `[ktk: full log: ktk show k7f3 raw]`
      - the same call with `save` returning `null` gives `boom`, line break, `[ktk: full output could not be saved]`
      - 700 lines `line 1` to `line 700`, 0, `generic`, `[]` ends with `[ktk: lines 121-620 of 700 hidden; show them: ktk show k7f3 121-620]`
    - Create `test/evidence.test.js` with `compose` and logs of more than 300 noise lines around one error. For a Maven compile error, a Maven assertion, a Gradle compile error, a Jest diff, a pytest assertion and an Angular template error, every fact needed to fix it is in the output
    - Test there: a diff of 390 added lines and a search with 350 matches lose nothing. A diff of 619 lines ends its first page at line 500 and names the files on the next page
    - Test there: 60 Maven tests with the same error print it once and name all tests. 40 tests with different errors print 10 errors and list the other 30
    - Test `outcome(name, args, code, text)`:
      - `mvn`, `['-q', '-DskipTests', 'compile']`, 0, `''` gives `[ktk: ok, exit code 0, no output]`
      - `git`, `['diff', '--quiet']`, 1, `''` gives `[ktk: exit code 1, no output]`
      - `grep`, `['x']`, 1, `''` gives `[ktk: no matches]`, with exit code 2 it gives `[ktk: exit code 2, no output]`
      - `mvn`, `['-q', 'compile']`, 0, `WARNING: x` gives `[ktk: exit code 0]`. With exit code 1, without `-q`, or with `help:evaluate` instead of `compile` it gives `''`
    - **Done when:** `node --test test/run.test.js test/evidence.test.js`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.7, 5.14, 5.16, 5.17, 6.11, 6.12, 10.5, 12.2, 12.3, 12.6_
  - [x] 6.2 Implement `src/cli.js`
    - **Files:** `src/cli.js`, `test/cli.test.js`
    - Follow the command table. Copy the help text exactly
    - The tests start `process.execPath` with `[<path of bin/ktk.js>, ...args]` through `spawnSync`, with a temp folder as `cwd` and `env` `{ ...process.env, KTK_HOME: <second temp folder>, USERPROFILE: <third temp folder> }`
    - Test `git status` after `git init` in the temp folder: stdout contains `clean`, exit code 0
    - Test a batch file: write `gradlew.bat` with the lines `@echo off`, `echo error: %*`, `exit /b 3`, joined with `\r\n`. Run `ktk gradle test "a b"` (three arguments: `gradle`, `test`, `a b`). Exit code is 3, stdout contains `"a b"` with the quotes, and `--console=plain`
    - Test the same batch file with `KTK_DISABLED` set to `1`: exit code is 3
    - Test `gradle test` with the extra argument `%PATH%`: exit code 1, stderr contains `not supported for batch files`
    - Test `dir /s /b *.java` with 430 files in two packages below `src/main/java/com/acme`: the last line names a `ktk show` command. Running it prints first `src/main/java/com/acme/` and last a line that starts with `[ktk: lines`. `show zzzz` gives exit code 1
    - Test `hook` with stdin `{"tool_input":{"command":"git status"}}`: stdout contains `ktk git status`, exit code 0. With stdin `x`: empty stdout, exit code 0
    - Test `hook` with `KTK_DEBUG` set to `1` and stdin `PAYLOAD`: `hook-debug.log` contains `PAYLOAD`
    - Test `install -g kiro`, `install kiro`, `uninstall -g kiro` and `uninstall --all` in this order: exit code 0 each time, and the hook files exist or are gone as expected
    - Test `update --refresh`: after `install -g kiro`, replace `bin/ktk.js` with `old/ktk.js` in the hook file. The command restores the file, exit code 0
    - Test exit code 1 for `update --x`, `update --check --refresh`, `nope`, `init --x`, `install`, `install cursor`, `uninstall` and `uninstall --all kiro`. Test exit code 0 for `doctor`, `gain`, `--help` and `--version`
    - Test masking: `cat .env` with `DB_PASSWORD=Zx9!demoPass` prints `DB_PASSWORD=[MASKED:password]` and ends with `[ktk: masked password x1]`. After `cat` of a 500 line file with that value and `hook` with `KTK_DEBUG` set to `1` and that value in the command, no file in the user data folder contains `demoPass`. With `{bad` in `masking.json`, `cat .env` gives exit code 1 and empty stdout
    - Test `.ktk.json` with `{"mode":"mask-only"}`: `cat` of a 500 line file prints all lines, and a password in it is masked
    - Test a batch file that starts a detached process which inherits its output and runs for 60 seconds: `ktk gradle test` ends within 15 seconds with the exit code of the batch file
    - Test masking of a batch file that prints `error: password=demo-7 phone=0901234567` and exits with 3, of `raw node -e ...` that prints a password to stdout and a phone number to stderr, and of `git diff --cached`
    - Test `install -g kiro --terminal` with `APPDATA` set to a temp folder whose `Kiro\User\settings.json` contains `{"terminal.integrated.defaultProfile.windows":"Command Prompt"}`: the file gets the setting. The hook then turns `node a.js` with a `cwd` into a line that starts with `ktk mark & cd /d`, without `cwd` in the tool input. `uninstall -g kiro` restores the original text of the file
    - Test that `ktk npx jest` starts the same tool as `ktk jest`, and that a command without a filter runs like `ktk raw`
    - Test a `mvn.cmd` that prints nothing, with its folder as `maven.home` in `config.json`: `mvn -q -DskipTests compile` prints `[ktk: ok, exit code 0, no output]`, also in the mode `mask-only`. `raw node -e "process.exit(4)"` prints nothing to stdout and `[ktk: exit code 4, no output]` to stderr
    - Test `rewrite "mvn test"` prints `ktk mvn test`, and `rewrite dir` prints `(unchanged)`
    - **Done when:** `node --test test/cli.test.js`
    - _Requirements: 3.6, 3.7, 4.1, 5.9, 5.10, 5.11, 4.3, 4.5, 5.1, 10.5, 11.5, 12.1, 12.5, 13.5, 13.6, 14.2, 14.7, 14.8, 5.15, 10.6, 15.9, 15.10, 15.11, 15.12_
  - [x] 6.3 Write the property tests
    - **Files:** `test/properties.test.js`
    - Use the generator from the Testing Strategy. Write one `test(...)` per property
    - Property 1 and 2: 5000 command lines. Each is 1 to 8 words joined with a space, picked from `mvn`, `test`, `git`, `status`, `cd`, `api`, `&&`, `&`, `||`, `|`, `"a b"`, `2>&1`, `2>nul`, `| tail -5`, `| more`, `>`, `x.log`, `dir`, `npm`, `%A%`, `^`, `"`, `tree`, `/f`
    - Property 2 check: remove every `||`, `2>&1`, `2>nul`, `| tail -5` and `| more` from the result, then it must not match `/[|<>^]/`
    - Property 3: 500 lists of 0 to 59 lines, picked from `''`, `'a'`, `'  b  '`, and 30 times `z`
    - Property 4: for each key of `FILTERS`, 200 outputs of 0 to 29 lines, picked from `[ERROR] x`, `[INFO] BUILD FAILURE`, `junk`, `''`, `> Task :a`, `\tat org.junit.X`. Always add a last line `z`. Call `compose(raw, 1, key, ['test'], () => 'f')`
    - Property 5: 500 inputs of 1 to 10 pieces joined without separator, picked from `{`, `}`, `"tool_input"`, `:`, `"command"`, `"git status"`, `null`, `[`, `]`, `,`, `1`
    - **Done when:** `node --test test/properties.test.js`
    - **Validates: Requirements 1.1, 2.1, 2.5, 3.3, 3.5, 3.6, 5.3, 5.4**

- [x] 7. Write the user documentation
  - [x] 7.1 Create `README.md`
    - **Files:** `README.md`
    - Language: English. Sections in this order: What it does, Requirements, Install, Set up Kiro, Commands, Configuration, Supported commands, Long lists and hidden lines, Masking of sensitive data, Troubleshooting, Update, Uninstall
    - Install: `cd C:\tools\kiro-token-killer`, `npm install -g .`, `ktk doctor`
    - Set up Kiro: select Command Prompt as default terminal profile in Kiro, run `ktk install -g kiro` for all projects or `ktk install kiro` in one project, start a new Kiro session. Kiro IDE older than 1.4.236: add `--deny`
    - Configuration: the examples of `config.json` and `.ktk.json` from the design section Data Models, and both modes
    - Long lists and hidden lines: a tree, a marker for hidden lines, and how long outputs are saved
    - Masking: the types, the example of `masking.json`, and that only output passing through `ktk` is masked
    - Supported commands: one row per key of `ELIGIBLE` in `src/rewrite.js`
    - Troubleshooting: `hook-debug.log`, `KTK_DEBUG=1`, `KTK_DISABLED=1`, and a warning that logs in `%USERPROFILE%\.ktk` can still contain confidential build output, although sensitive data is masked
    - Update: `ktk update --check`, `ktk update`, and `ktk update --refresh` for installations without a git clone
    - Uninstall: `ktk uninstall --all`, then `npm uninstall -g kiro-token-killer`
    - **Done when:** `node -e "const t=require('fs').readFileSync('README.md','utf8');for(const s of ['ktk install -g kiro','ktk uninstall --all','ktk doctor','KTK_DEBUG','npm uninstall -g kiro-token-killer'])if(!t.includes(s))process.exit(1)"`
    - _Requirements: 10.1, 11.1, 12.1_

- [x] 8. Final checkpoint
  - Run `npm test`. All tests must pass
  - Run `node bin/ktk.js rewrite "cd api && mvn test"`. The output must be `cd api && ktk mvn test`
  - Check that `package.json` has no `dependencies` and no `devDependencies`
  - Do not run `npm install -g` and do not run `ktk install`. The user does this

## Task Dependency Graph

```mermaid
flowchart TD
  T11[1.1] --> T21[2.1] & T22[2.2] & T23[2.3] & T24[2.4] & T25[2.5] & T26[2.6] & T27[2.7] & T28[2.8]
  T24 & T26 --> T29[2.9]
  T21 --> T31[3.1]
  T24 --> T32[3.2]
  T22 --> T33[3.3] & T34[3.4]
  T31 & T32 & T33 & T34 & T23 & T25 & T26 & T27 & T28 & T29 --> T4[4]
  T4 --> T51[5.1] & T52[5.2] & T53[5.3]
  T51 & T52 & T53 --> T61[6.1] --> T62[6.2] & T63[6.3]
  T62 & T63 --> T71[7.1] --> T8[8]
```

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8"] },
    { "id": 2, "tasks": ["2.9", "3.1", "3.2", "3.3", "3.4"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5.1", "5.2", "5.3"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["6.2", "6.3"] },
    { "id": 7, "tasks": ["7.1"] },
    { "id": 8, "tasks": ["8"] }
  ]
}
```

## Notes

- There are no optional tasks. Every task is required.
- The following checks need the real company laptop and are done by the user after task 8. They are not tasks for the agent:
  1. `npm install -g .` in the project folder, then `ktk doctor` shows `git`, `maven` with `(IntelliJ)`, `npm`, `jdks`, `mode` `filter`, `masking` `on` and `ktk on PATH`.
  2. `ktk install -g kiro --terminal`, then restart Kiro. Ask Kiro to run `ktk doctor`: the line `kiro terminal` ends with `(active here)`. Ask Kiro to run `git status`. The executed command contains `ktk git status`.
  3. `ktk mvn test` works in a real Maven project with the company repository.
  4. `ktk find . -name "*.java"` works in a folder that contains `.java` files.
  5. No PowerShell block message appears.
  6. Masking matches the company standard, tested with invented values.
