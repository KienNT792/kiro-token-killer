# Requirements Document

## Introduction

Version of this specification: 1.0.0-rc.3.

Kiro Token Killer (`ktk`) is a command line tool for Windows. It runs a developer command, shortens the output before Kiro reads it, keeps the exit code, and saves the full output when information was removed. A Kiro `PreToolUse` hook changes supported commands to their `ktk` form, for example `mvn test` becomes `ktk mvn test`.

Target environment: Windows 11, Kiro IDE 1.4.236 or later, terminal profile Command Prompt (`cmd.exe`), Node.js 18 or later. PowerShell is blocked by company policy.

### Fixed Decisions

These decisions are final. Do not ask about them and do not replace them.

| # | Topic | Decision |
|---|---|---|
| D1 | Language | JavaScript, CommonJS, `'use strict'`. No TypeScript, no build step |
| D2 | Dependencies | None. No `dependencies`, no `devDependencies`. Only Node built-in modules |
| D3 | Test runner | `node:test` and `node:assert`, started with `npm test` |
| D4 | Agent support | Kiro IDE only |
| D5 | Shell syntax | `cmd.exe` only |
| D6 | Maven | Maven bundled with IntelliJ IDEA. `mvnw` is never run, because recent `mvnw.cmd` scripts call PowerShell |
| D7 | Gradle | `gradlew.bat` in the current folder, otherwise `gradle` from PATH |
| D8 | User data folder | `%USERPROFILE%\.ktk`, or the value of the environment variable `KTK_HOME` |
| D9 | Output encoding | UTF-8 |
| D10 | Timeout | None. `ktk` waits until the command ends |
| D11 | stdout and stderr | Merged in arrival order and printed to stdout |
| D12 | Unknown situation in the hook | Leave the command unchanged |
| D13 | Masking | Always on. The whole value is replaced by `[MASKED:<type>]`. There is no switch to turn it off |
| D14 | Shortening | Only noise is removed. Source code and search results are divided into pages, with the exceptions in Requirement 9. Short output stays unchanged |
| D15 | Terminal of Kiro | Command Prompt. Its end marks are enabled by a Kiro setting that is changed only with `--terminal` |

### Out of Scope

Kiro CLI, Claude Code, Git Bash syntax, macOS, Linux, pnpm, yarn, docker, kubectl, a configuration UI, publishing to a registry, any network call other than the `git fetch` of `ktk update`, automatic update checks.

## Glossary

- **KTK**: The command line tool described in this document.
- **Hook**: The command `ktk hook`, started by Kiro before each shell command.
- **Rewriter**: The function that turns a command line into its `ktk` form.
- **Runner**: The part of KTK that starts a tool and prints the shortened output.
- **Filter**: A function that turns raw output into shortened output.
- **Tool**: One of `git`, `mvn`, `gradle`, `npm`, `ng`, `jest`, `vitest`, `tsc`, `eslint`, `prettier`, `pytest`, `mypy`, `ruff`, `pip`, `ls`, `tree`, `dir`, `cat`, `find`, `grep`, `findstr`, `rg`.
- **Live mode**: KTK prints the output line by line while the tool runs. It masks sensitive data and does not filter or save the output.
- **Marks**: Invisible terminal sequences (OSC 633) that tell Kiro when a command starts and ends.
- **Mode**: `filter` shortens output. `mask-only` prints the complete output of the unchanged command and only masks Sensitive data.
- **Source-like output**: The output of `git diff`, `git show`, `git blame`, `git log -p` and `cat`.
- **Truncated**: Useful lines or characters were removed because of a size limit. Removing known noise is not truncation.
- **Saved output**: The filtered lines, the unfiltered output, or both, of one command, stored under an id of four characters.
- **Sensitive data**: Passwords, secrets, tokens, keys, phone numbers, email addresses, postal addresses, names of persons, identity numbers, account and card numbers, and birthdays.
- **Vectors**: The file `test/vectors.json` with inputs and exact expected results.

## Requirements

### Requirement 1: Rewrite supported commands

**User Story:** As a developer using Kiro, I want supported commands to run through KTK automatically, so that I do not have to change my prompts.

#### Acceptance Criteria

1. WHEN the Rewriter receives a command line that contains an eligible Tool command, THE Rewriter SHALL return the command line with that Tool command replaced by its `ktk` form and all other text unchanged.
2. WHEN a command line contains several commands joined by `&&`, `||` or `&` outside double quotes, THE Rewriter SHALL evaluate each command separately.
3. WHEN an eligible command ends with `2>&1`, THE Rewriter SHALL remove `2>&1` from that command.
4. WHEN a command starts with `mvnw`, `gradlew`, `pip3`, `type`, `npx <tool>` or `python -m <module>` as listed in the design, THE Rewriter SHALL use the matching Tool name.
5. THE Rewriter SHALL produce exactly the result listed in the `rewrite` section of the Vectors for every listed input.
6. WHEN a command of a report tool (`mvn`, `gradle`, `npm`, `ng`, `jest`, `vitest`, `tsc`, `eslint`, `prettier`, `pytest`, `mypy`, `ruff`, `pip`) ends with `2>nul`, `| head`, `| tail` or `| more`, THE Rewriter SHALL remove that ending. For other tools it SHALL only remove `2>&1` and `2>nul`.
7. IF a command asks for JSON output, THEN THE Rewriter SHALL leave it unchanged.

### Requirement 2: Leave unsafe commands unchanged

**User Story:** As a developer, I want risky or unclear commands to stay as they are, so that KTK never changes what a command does.

#### Acceptance Criteria

1. IF a command line contains `^`, `\"` or a line break anywhere, or contains a pipe, a parenthesis, `<` or `>` outside double quotes other than the endings in criterion 1.6, THEN THE Rewriter SHALL return no rewrite.
2. IF a command changes a repository or publishes something (`git push`, `git commit`, `git checkout`, `mvn deploy`, `gradle publish`), THEN THE Rewriter SHALL leave it unchanged.
3. IF a command starts a server or a watch mode, THEN THE Rewriter SHALL leave it unchanged.
4. IF a command uses the Windows form of `find` or `tree`, such as `find "text" file` or `tree /f`, THEN THE Rewriter SHALL leave it unchanged.
5. WHEN the input is already in `ktk` form, THE Rewriter SHALL return no rewrite.

### Requirement 3: Kiro hook

**User Story:** As a developer, I want the hook to be reliable, so that a problem in KTK never stops Kiro.

#### Acceptance Criteria

1. WHEN the Hook receives JSON with a string in `tool_input.command` and the Rewriter returns a rewrite, THE Hook SHALL print `hookSpecificOutput.updatedInput` containing every original `tool_input` field with only `command` changed, and exit with code 0.
2. THE Hook SHALL NOT print a `permissionDecision` field.
3. WHEN the Rewriter returns no rewrite, THE Hook SHALL print nothing and exit with code 0.
4. WHILE the option `--deny` is set, WHEN the Rewriter returns a rewrite, THE Hook SHALL print the rewritten command to stderr and exit with code 2.
5. IF the input is not valid JSON or has no string in `tool_input.command`, THEN THE Hook SHALL write one diagnostic line with field names only to `hook-debug.log`, print nothing and exit with code 0.
6. IF an unexpected error occurs, THEN THE Hook SHALL exit with code 0.
7. WHERE the environment variable `KTK_DEBUG` is `1`, THE Hook SHALL append the complete input to `hook-debug.log`.

### Requirement 4: Run tools without PowerShell

**User Story:** As a developer on a restricted laptop, I want KTK to start tools without PowerShell, so that company policy does not block it.

#### Acceptance Criteria

1. THE Runner SHALL start `.exe` files directly and `.cmd` or `.bat` files through `cmd.exe /d /s /c`.
2. THE Runner SHALL NOT start `powershell`, `pwsh` or a `.ps1` file.
3. IF an argument for a `.cmd` or `.bat` file contains `"`, `%`, a line break or a NUL character, THEN THE Runner SHALL stop with an error before starting the tool.
4. THE Runner SHALL search executables only in absolute PATH folders and in the folders listed in the design, never in the current folder except for `gradlew.bat`.
5. IF a required executable is missing, THEN THE Runner SHALL print an error that names it and suggests `ktk doctor`, and exit with code 1.

### Requirement 5: Preserve results

**User Story:** As a developer, I want correct exit codes and access to the full output, so that Kiro can trust and investigate the result.

#### Acceptance Criteria

1. WHEN a tool ends, THE Runner SHALL exit with the exit code of the tool.
2. IF a tool cannot be started, THEN THE Runner SHALL exit with code 127.
3. IF a tool fails and produced output, THEN THE Runner SHALL print at least one line of that output.
4. WHEN the output was Truncated, or the tool failed and the Filter removed text, THE Runner SHALL store a Saved output and print as last line how to show the missing part with `ktk show <id>`.
5. WHEN a tool succeeds, produced more than 1500 characters and the Filter removed all of it, THE Runner SHALL print `ok`.
6. WHEN a tool command, `ktk show` or a save runs, THE Runner SHALL delete Saved outputs that are older than 24 hours, exceed the newest 50, or exceed 50 MiB in total. The newest Saved output SHALL stay regardless of its size.
7. WHILE the captured output is larger than 20 MiB, THE Runner SHALL keep the first 10 MiB and at least the last 10 MiB.
8. WHEN lines are hidden, THE output SHALL contain a marker with the first and last hidden line number at that position.
9. WHEN `ktk show <id> <from>-<to>` runs, THE Runner SHALL print these lines, at most 400 per call, and name the command for the next lines.
10. WHEN a shown range belongs to a tree, THE Runner SHALL first repeat the parent folders of its first line.
11. WHEN `ktk show <id> raw` runs, THE Runner SHALL print the unfiltered output of a tool.
12. THE Runner SHALL store the filtered lines only when some of them are hidden or cut, and the unfiltered output only when the last line names `ktk show <id> raw`.
13. WHEN the same content is saved again, THE Runner SHALL keep one copy and its id.
14. WHEN the output has at most 1500 characters, or the Filter makes it less than 20 percent shorter, THE Runner SHALL print it unfiltered, unless it has more than 400 lines or a line with more than 2000 characters. This does not apply to `git status` and `git log`.
15. WHEN a tool has ended and a background process keeps its output open, THE Runner SHALL continue after one second without output.
16. WHEN a tool command printed nothing, THE Runner SHALL print one line with its outcome: `[ktk: ok, exit code 0, no output]`, `[ktk: no matches]` for exit code 1 of `grep`, `findstr` or `rg`, otherwise `[ktk: exit code <n>, no output]`. `ktk raw` prints this line to stderr. Other commands in Live mode print no such line.
17. WHEN `mvn` with `-q` and a lifecycle phase succeeds and its output does not contain `BUILD SUCCESS`, THE Runner SHALL print `[ktk: exit code 0]` above the output.

### Requirement 6: Java builds

**User Story:** As a Java developer, I want short Maven and Gradle output that keeps every failure, so that Kiro can fix the build.

#### Acceptance Criteria

1. WHEN a Maven lifecycle goal runs, THE Filter SHALL keep compile errors with their detail lines, failed tests with the application stack frames, `Caused by:` lines, test totals, the reactor summary and the build result, and SHALL remove download and progress lines.
2. WHEN a Gradle task runs, THE Filter SHALL keep failed tasks, failed tests, compile errors, the `What went wrong` block and the build result.
3. WHEN Maven prints a compile error twice, THE Filter SHALL keep it once.
4. WHEN a Maven goal outside the lifecycle list runs, THE Filter SHALL only apply the general size limits.
5. THE Filter SHALL produce exactly the result listed in the `filters` section of the Vectors for every listed input.
6. WHEN Spring Boot prints `APPLICATION FAILED TO START`, THE Filter SHALL keep its description and action.
7. THE Filter SHALL remove stack frames of the JDK, Spring, JUnit, Hibernate, Mockito, AssertJ, Tomcat, Maven and Gradle, but SHALL keep frames in the first three packages of the failed test.
8. THE Filter for Gradle SHALL keep the output of build scripts and plugins, such as `println`, lint and Checkstyle messages.
9. WHEN Gradle prints a failed test without its assertion message, THE Filter SHALL tell the agent to add `-i`.
10. THE Runner SHALL make Maven, Gradle and Python print UTF-8, so that Vietnamese text stays readable on every JDK version.
11. WHEN several tests fail with the same error at the same place, THE Filter for Maven, Gradle and pytest SHALL print the error once and name the other tests.
12. WHEN tests fail with more than 10 different errors, THE Filter SHALL print the 10 most frequent errors and name the remaining tests.

### Requirement 7: Maven and JDK selection

**User Story:** As a developer with Java 8, 17, 21 and 25 projects, I want KTK to pick the right Maven and JDK, so that builds work without manual setup.

#### Acceptance Criteria

1. THE Runner SHALL select Maven in this order: `maven.home` from the user configuration, the newest IntelliJ IDEA installation, `MAVEN_HOME`, PATH.
2. WHERE `maven.settings` is set in the user configuration, THE Runner SHALL pass it to Maven with `-s`.
3. WHEN Maven runs and the required Java version differs from the version of `JAVA_HOME`, THE Runner SHALL set `JAVA_HOME` for that process to an installed JDK with the required version.
4. WHEN Gradle runs and `JAVA_HOME` is set, THE Runner SHALL keep `JAVA_HOME` unless the configuration sets `java`.
5. IF no JDK with the required version is installed, THEN THE Runner SHALL leave `JAVA_HOME` unchanged.
6. THE Runner SHALL read the required version from the configuration, then from `pom.xml`, then from `build.gradle` or `build.gradle.kts`, starting in the current folder and going up at most three parent folders.

### Requirement 8: Front-end and Python tools

**User Story:** As a full-stack developer, I want short output for Angular, JavaScript and Python tools, so that Kiro sees only failures and totals.

#### Acceptance Criteria

1. WHEN `ng`, `npm`, `jest`, `vitest`, `tsc`, `eslint` or `prettier` runs, THE Runner SHALL use the Filter assigned in the design.
2. WHEN `pytest`, `mypy` or `pip` runs, THE Runner SHALL start it as a module of the project virtual environment if one exists, otherwise of the Python on PATH.
3. IF an npm script would start a server or a watch mode, THEN THE Runner SHALL use Live mode.
4. THE Runner SHALL use the executable, arguments, Filter and mode listed in the `plan` section of the Vectors for every listed input.
5. IF a Node.js tool is not installed in the project or on PATH, THEN THE Runner SHALL run it through `npx`.
6. THE Filter for `pytest` SHALL remove traceback entries of pytest itself.

### Requirement 9: Git and file tools

**User Story:** As a developer, I want compact Git and file output, so that exploring a repository uses fewer tokens.

#### Acceptance Criteria

1. WHEN `git status` runs without options, THE Runner SHALL print the branch line and one line per changed file, or `clean` when nothing changed.
2. WHEN `git log` runs without a limit, THE Runner SHALL limit it to 20 commits and state the limit in the output.
3. THE Filter for Source-like output SHALL keep every line, divide output of more than 500 lines (`cat`: 400 lines) into pages, and name the files on later pages. Only changes in lock files are reduced to 10 lines.
4. THE Filter for `git diff` SHALL keep blank lines and trailing spaces inside the diff.
5. THE Filter for searches SHALL keep every match outside build and dependency folders and divide more than 400 lines into pages.
6. WHEN `tree` or `find` skips build or dependency folders, THE output SHALL state that paths were hidden.
7. WHEN `cat` reads a file with more than 400 lines, THE output SHALL be shortened, state the total number of lines and name the command `ktk cat <file> <from>-<to>` for the hidden lines.
8. THE Runner SHALL print Git file names with non-ASCII characters readable.
9. WHEN `git status` finds conflicts or a detached HEAD, THE output SHALL point to `ktk raw git status`.
10. WHEN `cat` reads a UTF-16 file with a byte order mark, THE output SHALL be the decoded text.
11. WHEN `grep` runs without naming `.git` or `node_modules`, THE Runner SHALL exclude these folders.
12. WHEN a command prints more than three paths, THE output SHALL be a tree that prints each folder once, if that is at least 10 percent shorter.
13. WHEN a search prints line numbers and at least one file has several matches, THE output SHALL print each file name once, above its matches.
14. WHEN `dir /s /b` runs, THE Runner SHALL list the matching files itself, skip build and dependency folders, and exit with code 1 when nothing matches.

### Requirement 10: Configuration

**User Story:** As a developer, I want a small configuration file, so that I can adapt KTK to company paths.

#### Acceptance Criteria

1. THE Runner SHALL read optional settings from `config.json` in the user data folder.
2. THE Runner SHALL read only the keys `java` and `mode` from `.ktk.json` in the current folder and ignore every other key in that file.
3. IF a configuration file is not valid JSON, THEN THE Runner SHALL print a warning to stderr and continue without it.
4. IF `maven.home` is set and contains no `bin\mvn.cmd`, THEN THE Runner SHALL stop with an error and exit code 1.
5. WHERE the environment variable `KTK_DISABLED` is `1`, THE Hook SHALL rewrite nothing and THE Runner SHALL use Live mode.
6. WHERE the Mode is `mask-only`, THE Runner SHALL start the tool with the original arguments and print its complete output with Sensitive data masked.

### Requirement 11: Install and uninstall the Kiro setup

**User Story:** As a developer, I want to install and remove the Kiro setup with one command, for one project or for all my projects, so that I do not edit files by hand.

#### Acceptance Criteria

1. WHEN `ktk install kiro` runs, THE KTK SHALL write `.kiro/hooks/ktk.json` and `.kiro/steering/ktk.md` in the current folder with the exact content defined in the design.
2. WHEN a file already has the expected content, THE KTK SHALL print `unchanged` for it and not write it.
3. WHERE `--dry-run` is set, THE KTK SHALL print the planned changes and change nothing.
4. WHERE `--deny` is set, THE KTK SHALL add `--deny` to the hook command.
5. IF an unknown option or target is given, or the target is missing, THEN THE KTK SHALL print an error and exit with code 1.
6. WHERE `-g` or `--global` is set, THE KTK SHALL use the `.kiro` folder in the user home folder instead of the current folder.
7. WHEN `ktk uninstall kiro` runs, THE KTK SHALL remove the two files of the selected scope and no other file.
8. IF one of the two files exists and was not created by KTK, THEN THE KTK SHALL neither overwrite nor remove it.
9. WHEN `ktk uninstall --all` runs, THE KTK SHALL remove the setup from the user home folder, the current folder and every project recorded by `ktk install kiro`, and remove the known KTK files in the user data folder.
10. WHEN `ktk uninstall --all` ends, THE KTK SHALL print the command `npm uninstall -g kiro-token-killer` and not run it.

### Requirement 12: Diagnostics and statistics

**User Story:** As a developer, I want to check the setup and the savings, so that I can decide whether KTK is worth using.

#### Acceptance Criteria

1. WHEN `ktk doctor` runs, THE KTK SHALL print one line for each check listed in the design, use `NOT FOUND` for missing items and exit with code 0.
2. WHEN a command ran outside Live mode, THE Runner SHALL append its name and byte counts to `stats.jsonl`.
3. THE statistics SHALL NOT contain arguments, paths or output. A repeated command is recognized by a short hash.
4. WHEN `ktk gain` runs, THE KTK SHALL print runs, estimated tokens and the saved percentage per command and in total, using bytes divided by 4 as the estimate.
5. WHEN `ktk rewrite "<command>"` runs, THE KTK SHALL print the rewritten command or `(unchanged)`.
6. IF writing statistics or logs fails, THEN THE Runner SHALL still print the output and return the correct exit code.
7. WHEN `ktk gain --recovery` runs, THE KTK SHALL print how often shortened output was fetched again with `ktk show`, `ktk raw` or the same command within two minutes.

### Requirement 13: Update

**User Story:** As a developer, I want to update KTK with one command, so that the program and every Kiro setup stay on the same version.

#### Acceptance Criteria

1. WHEN `ktk update` runs in a git clone that is behind its upstream branch, THE KTK SHALL fast-forward the clone and then refresh every existing setup.
2. WHERE `--check` is set, THE KTK SHALL print the versions and new commits and change no project file.
3. IF the clone has local changes or local commits, or the new version needs a newer Node.js, THEN THE KTK SHALL stop with an error and leave the clone unchanged.
4. IF KTK was not installed from a git clone, THEN THE KTK SHALL print how to update by hand and exit with code 1.
5. WHERE `--refresh` is set, THE KTK SHALL only rewrite the files of existing setups with the current content and keep the `--deny` option of each setup.
6. THE KTK SHALL NOT check for updates unless the user runs `ktk update`.

### Requirement 14: Mask sensitive data

**User Story:** As a developer in a company with data protection rules, I want sensitive data to be hidden before the agent reads it, so that it does not leave my laptop through the agent.

#### Acceptance Criteria

1. THE Runner SHALL replace Sensitive data in the output of every Tool and of `ktk raw` with `[MASKED:<type>]` before printing it, with exactly the results listed in the `mask` section of the Vectors.
2. THE Runner SHALL mask before it filters, so that no Saved output contains the original value.
3. WHEN the printed text contains masked values, THE Runner SHALL end the output with one line such as `[ktk: masked password x2, phone x1]`.
4. THE Runner SHALL mask the values of environment variables with a sensitive name, and of such entries in the `.env` files of the current folder, wherever these values appear.
5. WHERE `masking.json` exists in the user data folder, THE Runner SHALL add its names and patterns to the built-in rules.
6. IF `masking.json` is invalid, THEN THE Runner SHALL print an error, return exit code 1 and not start the Tool.
7. THE KTK SHALL mask Sensitive data in `hook-debug.log` and in its error messages.
8. THE Hook SHALL pass the command to Kiro without masking, because a masked command would not work.
9. THE KTK SHALL delete Saved outputs that an earlier version stored without masking.
10. THE steering file SHALL tell the agent never to write `[MASKED:<type>]` into a file.

### Requirement 15: Reliable results in Command Prompt

**User Story:** As a developer whose company blocks PowerShell, I want Kiro to receive the complete output in Command Prompt, so that the agent does not repeat commands or work with empty results.

#### Acceptance Criteria

1. WHERE Kiro uses Command Prompt, WHEN the tool input has a `cwd`, THE Hook SHALL remove it and put `cd /d "<cwd>" && ` in front of the command, because Kiro would otherwise use the PowerShell separator `;`.
2. WHERE Kiro uses Command Prompt, WHEN a command starts with `cd <folder>;` or `cd <folder> &&`, THE Hook SHALL replace this part by `cd /d <folder> && `.
3. WHERE the Marks are enabled, THE KTK SHALL send the start Mark before and the end Mark with the exit code after each command that it runs in a terminal.
4. WHERE the Marks are enabled, THE Hook SHALL put every other command, and every line with several commands, between `ktk mark` and `ktk done`.
5. THE Hook SHALL return exactly the results listed in the `terminal` section of the Vectors.
6. WHERE Kiro uses another shell, THE Hook SHALL change nothing but the Tool command.
7. WHEN `ktk install -g kiro --terminal` runs, THE KTK SHALL add the Marks setting to the Kiro user settings and leave all other text of the file unchanged.
8. IF the settings already contain another value for the same key, THEN THE KTK SHALL print an error with the required value and change nothing.
9. WHEN `ktk uninstall -g kiro` or `ktk uninstall --all` runs, THE KTK SHALL remove the Marks setting.
10. WHEN a command runs longer than 0.7 seconds in Command Prompt of Kiro without Marks, THE Runner SHALL print that the result can be missing and that `ktk doctor` helps.
11. WHEN `ktk` receives a wrapper such as `npx jest` or `python -m pytest`, THE KTK SHALL treat it as the Tool behind the wrapper.
12. WHEN `ktk` receives a command without a Filter, THE KTK SHALL run it like `ktk raw`.
