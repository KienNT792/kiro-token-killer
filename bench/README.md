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

### Automatic, with your own repositories

```bat
node bench\ab.js auto
```

The script asks for the path of one Java and one Angular repository. The paths can also be given in the command: `node bench\ab.js auto D:\projects\order-service D:\projects\shop-ui`. It then does everything except the two steps that only work in the window of Kiro:

| Step | Who |
|---|---|
| Copy the last commit of the current branch, install the dependencies | script |
| Find suitable tests, put a fault into the code, prove that the test finds it | script |
| Open the folder in Kiro, copy the prompt to the clipboard | script |
| Paste the prompt into a new session, wait until Kiro has finished | you |
| Enter the number at `Est. Credits Used` | you |
| Check the repair, store the result, prepare the next run, print the report | script |

- **Branches:** the repository can be on any branch. The script uses its last commit and changes nothing in the repository. Uncommitted files are left out.
- **`env.local`:** is not copied when Git ignores it, because it can contain passwords. Tests that need a Spring context, a database, a broker or `env.local` are skipped. Unit tests with mocks remain.
- **Java 8, 17 and 21:** `ktk` selects the JDK from `pom.xml`. If it finds the wrong one, put `{"java": "17"}` into `.ktk.json` of the repository.
- **Angular:** the tests run with Jest, Vitest or Karma, depending on the workspace, and with the Node version of the Command Prompt. When there are too few suitable tests, the script uses compile errors.
- After two runs the script shows how many credits all runs need, and asks whether to continue. Answer `q` to stop at any time. The same command continues later.
- To start again with other repositories, delete the folder `%USERPROFILE%\ktk-ab`.

The rules for a fair comparison below also apply here. The following sections describe the single steps.

### Single steps, with public repositories

Ten repair tasks (seven Java, three Angular). Each task runs once in the mode `filter` and once in `mask-only`. Both runs use the same hook and steering files, so only the shortening differs.

The commands run in Command Prompt, in the folder of `ktk`. The tasks need a JDK 17 or later, and access to the repositories of Maven and npm. The Maven of IntelliJ is enough. First check that the tasks work on this machine:

```bat
node bench\ab.js verify java-1
```

Expected: `ok     java-1: exit code 0 without the fault, 1 with it`. When Git cannot reach GitHub, the message names a zip file to download with the browser. `verify` without a task checks all of them. The three Angular tasks also need npm, and `angular-1` needs Chrome. Leave out a task that does not work, in both modes.

To measure with your own repositories instead, see [Tasks from your own repositories](#tasks-from-your-own-repositories).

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

### Tasks from your own repositories

Create `%USERPROFILE%\ktk-ab\tasks.json`. It replaces the built-in tasks. Keep this file and the results on your machine, because they contain code of your company.

```json
[
  {
    "id": "order-1",
    "folder": "D:/projects/order-service",
    "setup": ["mvn -q -DskipTests test-compile"],
    "check": "mvn test -Dtest=DiscountServiceTest",
    "edits": [
      {
        "file": "src/main/java/com/acme/order/DiscountService.java",
        "from": "if (total > LIMIT)",
        "to": "if (total >= LIMIT)"
      }
    ]
  }
]
```

| Key | Meaning |
|---|---|
| `folder` | Root folder of a git repository on this machine. It is only read |
| `setup` | Commands that run once, such as `npm ci`. May be left out |
| `check` | Command that passes without the fault and fails with it |
| `edits` | The fault. `from` must occur exactly once in the file |
| `prompt` | May be left out. The default asks to repair the command in `check` |

- Every run gets a copy of the last commit, with a new git history and without a remote. Files that are not committed are missing.
- The copy is prepared once, so that all runs use the same commit. Delete `%USERPROFILE%\ktk-ab\cache` to use a newer one.
- Choose tests that need no database, message broker or other service.
- Use at least 6 tasks, better 10, with different kinds of faults. With fewer than 6, no result is statistically significant.

Kiro can write the file. Open the repository in Kiro and send this prompt, with the path adapted. Use a session of its own, not one of the measured ones:

```text
Create the file %USERPROFILE%/ktk-ab/tasks.json with 6 repair tasks for this repository. Do not change any file of the repository.

Format: a JSON list of objects with these keys.
- "id": short neutral name, such as "task-1"
- "folder": absolute path of the root folder of this repository, written with /
- "setup": ["mvn -q -DskipTests test-compile"]
- "check": "mvn test -Dtest=<one existing test class>"
- "edits": list of {"file", "from", "to"}, where "file" is relative to the root folder

Rules:
1. Each task puts one realistic fault into code below src/main. Never edit tests.
2. "from" is one line or a part of it. It occurs exactly once in the file.
3. The test class in "check" passes now and fails with the fault. Read the test to be sure.
4. Choose only unit tests that need no database, message broker, network or container.
5. Use a different class for each task, and these kinds of faults: wrong comparison, wrong constant, missing null check, wrong field in a mapping, compile error in one file, wrong exception or message.
6. If you cannot write to that folder, print the complete JSON in the chat instead.
7. If the repository has several Maven modules, use "mvn test -pl <module> -am -Dtest=<class> -Dsurefire.failIfNoSpecifiedTests=false".
```

Then check the tasks. The faults are proven only when every line starts with `ok`:

```bat
node bench\ab.js verify
```

Do not read the solution to Kiro, and do not open `tasks.json` in a measured session.
