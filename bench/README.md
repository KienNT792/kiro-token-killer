# Benchmark

Fewer tokens in one output do not prove lower costs: an agent that misses something runs the command again, and every extra turn sends the whole context again. The benchmark therefore has two parts.

| Part | Question | Needs |
|---|---|---|
| Offline | Does `ktk` keep everything an agent needs, and how much text does it remove? | Windows, no AI |
| A/B in Kiro | Does `ktk` lower the credits per solved task? | Kiro IDE |

Latest results: [RESULTS.md](RESULTS.md).

## Offline benchmark

```bat
node bench\run.js --repo jsoup
node bench\run.js
```

It downloads five public projects at a fixed commit, injects faults, and runs each command twice: as typed, and as rewritten by the Kiro hook. The GitHub workflow `Benchmark` runs it on Windows for this version, for the mode `mask-only` and for version 0.7.0.

| Project | Covers |
|---|---|
| spring-petclinic | Maven, Gradle, Spring Boot, Git, search, file listing, masking |
| jsoup | Maven with few and with several hundred failures, search with thousands of matches |
| spring-petclinic-angular | Angular build, test, lint, TypeScript |
| luxon | npm, Jest, coverage |
| click | pytest, ruff, pip, grep |

A case has a **defect** when the exit code changed, when a needed fact cannot be found even with the `ktk show` command in the output, or when a planted secret is visible. The needed facts are written down in `cases.js` for each injected fault. For Maven and Gradle, the names of all failed tests are read from the XML reports, so that the answer key does not depend on `ktk`. For source code and searches, every line of the original output is required.

Columns of the report:

- **Facts**, **Lines needed**: found in the first output, without any extra call.
- **Extra calls**: `ktk show` calls that were needed to read everything.
- **Tokens**: characters divided by 4. This is an estimate and not a price.

Options: `--mode mask-only`, `--ktk <path of another ktk.js>`, `--work <folder>`, `--out <folder>`, `--print`.

## Terminal test

`bench/terminal` starts Visual Studio Code, on which Kiro is based, with Command Prompt as terminal. It installs the hook and the terminal setting, sends commands as an agent would, and checks that the complete output and the exit code arrive: fast and slow commands, several commands in one line, pipes, and commands in another folder. The workflow `Benchmark` runs it for two versions of the editor. It cannot start Kiro itself, because Kiro needs a login.

## A/B measurement in Kiro

Ten repair tasks (seven Java, three Angular). Each task runs once in the mode `filter` and once in `mask-only`. Both runs use the same hook and steering files, so only the shortening differs.

The commands run in Command Prompt, in the folder of `ktk`. The tasks need a JDK 17 or later, and access to the repositories of Maven and npm. The Maven of IntelliJ is enough. First check that the tasks work on this machine:

```bat
node bench\ab.js verify java-1
```

Expected: `ok     java-1: exit code 0 without the fault, 1 with it`. When Git cannot reach GitHub, the message names a zip file to download with the browser. `verify` without a task checks all of them. The three Angular tasks also need npm, and `angular-1` needs Chrome. Leave out a task that does not work, in both modes.

Then run one task after the other:

```bat
node bench\ab.js plan
node bench\ab.js start java-1 filter
```

`start` prepares a folder and prints the prompt. Open the folder in Kiro and send exactly this prompt in a new session. Kiro shows `Est. Credits Used` below the answer. Enter this number:

```bat
node bench\ab.js finish 0.42
node bench\ab.js report
```

Rules for a fair comparison:

1. Same model, same settings, a new session for every run, no additional prompts. Select a fixed model, because `Auto` can use another model in each run.
2. Run nothing else through `ktk` during a run, because its statistics are part of the result.
3. Follow the order of `plan`. It alternates which mode comes first.
4. Do not repeat a run because of its result. Repeat it only when Kiro or the network failed: run `start` again.
5. Stop a run after 30 minutes and enter the credits used so far. The check then counts it as failed.

`finish` runs the check itself. A run counts as failed when the check fails or when tests were changed.

Goals for version 1.0.0:

- The median of the credits is not higher than with `mask-only`.
- The success rate is not lower.
- Fewer than 5 percent of the tool commands are followed by a `ktk show`, `ktk raw` or a repetition.

Ten tasks only show large differences. The report prints a sign test: p below 0.05 needs nine of ten tasks in the same direction. When the credits are not lower, `mask-only` should become the default mode.

`node bench\ab.js verify` proves that each fault is found by its check, and that the check passes without the fault. The files are stored in `%USERPROFILE%\ktk-ab`, or in the folder of the environment variable `KTK_AB`.
