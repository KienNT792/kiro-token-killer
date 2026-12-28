# Testing 1.0.0-rc.3

A release candidate has all features of the final version. It becomes 1.0.0 when the open points below are confirmed on a real work machine.

## State

| Point | State |
|---|---|
| Unit tests on Windows with Node.js 18, 22 and 24 | passed |
| Offline benchmark on five public projects | 43 of 43 cases without a defect, see [results](../bench/RESULTS.md) |
| Hook in a real Kiro IDE | works on a company laptop |
| Output and exit codes in terminals of Visual Studio Code | 150 of 150 commands complete |
| Terminal setting in a real Kiro IDE | works on a company laptop |
| Maven of IntelliJ IDEA with company settings | **open** |
| Masking against the company standard | **open** |
| Credits compared with `mask-only` | **open** |

## Checks

Do them in this order. A later check only makes sense when the earlier ones passed.

### 1. Install or update

```bat
ktk update
ktk install -g kiro --terminal
ktk doctor
```

`ktk update` needs a git clone. With a downloaded zip, extract it to a new folder, run `npm install -g .` there, and use `ktk update --refresh` instead of `ktk update`.

Then restart Kiro.

For a first installation, follow [Install](../README.md#install) and [Set up Kiro](../README.md#set-up-kiro).

Expected in `ktk doctor`:

| Line | Value |
|---|---|
| `git`, `git unix tools`, `npm` | a path |
| `maven` | a path that ends with `(IntelliJ)` |
| `jdks` | every JDK that your projects need |
| `kiro terminal` | `Command Prompt, reports the end of commands` |
| `mode` | `filter` |
| `masking` | `on` |
| `hook (global)` or `hook (project)` | a path in one of both lines, not in both |
| `ktk on PATH` | a path |

### 2. Hook and terminal

Ask Kiro to run these commands, one after the other:

| Command | Expected |
|---|---|
| `ktk doctor` | the line `kiro terminal` ends with `(active here)` |
| `git status` | Kiro runs a command that contains `ktk git status` |
| `node -e "setTimeout(()=>{console.log('late');process.exit(3)},5000)"` | the output `late` after five seconds, and exit code 3 |
| `grep -rn <text> src` in a large project | the matches |
| any command in a subfolder of the workspace | the command starts with `cd /d`, not with `cd ... ;` |

- Kiro still runs `git status`: check the Kiro version. Before 1.4.236, run `ktk install -g kiro --deny`. Otherwise read `%USERPROFILE%\.ktk\hook-debug.log`.
- No message about blocked PowerShell appears.

### 3. A real project

- [ ] `ktk mvn test` uses the right JDK and the company repository, and ends with the same exit code as Maven.
- [ ] With a failing test, the output shows the test name, the message and the line in your code.
- [ ] `ktk find . -name "*.java"` and `ktk grep -rn <text> src` list the expected files.
- [ ] Vietnamese text is readable.

### 4. Masking

Use invented values, never real data. Create a file `test.env`, run `ktk cat test.env`, and compare the result with the company standard. Add missing types in `%USERPROFILE%\.ktk\masking.json`. Delete the file afterwards.

### 5. Credits

Follow [A/B measurement in Kiro](../bench/README.md#ab-measurement-in-kiro). Start with the task `java-1` in both modes to see how many credits one run needs. All tasks together are 20 runs.

## Conditions for 1.0.0

- Checks 1 to 4 pass.
- The median of the credits is not higher than with `mask-only`.
- The success rate is not lower.
- Fewer than 5 percent of the tool commands need their output again.

If the credits are higher, `mask-only` becomes the default mode of 1.0.0, because masking is useful in any case.

## Reporting a problem

Write down the `ktk` version (`ktk --version`), the Kiro version, the command and what was missing or wrong. This repository is public: do not post company output, paths, or files from `%USERPROFILE%\.ktk`. Masking does not recognize everything.

## Going back

To version 1.0.0-rc.1, in the folder of the clone. The first command removes the terminal setting, which rc.1 does not know:

```bat
ktk uninstall -g kiro
git checkout v1.0.0-rc.1
ktk install -g kiro
```

Back to the current version:

```bat
git checkout main
ktk update
ktk install -g kiro --terminal
```

To keep `ktk` and only switch off shortening, set `"mode": "mask-only"` in `%USERPROFILE%\.ktk\config.json`. To pause the hook, set the environment variable `KTK_DISABLED=1` and restart Kiro. Start a new Kiro session after each of these changes.
