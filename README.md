# Kiro Token Killer (`ktk`)

> **Release candidate 1.0.0-rc.2.** Tested on Windows with five public projects. Confirmed on a company laptop: the hook in Kiro. Not confirmed yet: the terminal setting in Kiro, and lower credits. How to test it, and how to go back: [docs/release-candidate.md](docs/release-candidate.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## What it does

`ktk` runs a developer command on Windows, shortens its output before Kiro reads it, keeps the exit code, and saves the full output when information was removed. A Kiro `PreToolUse` hook turns `mvn test` into `ktk mvn test` automatically.

- No dependencies, no PowerShell. No network calls, except `ktk update`, which uses `git fetch`.
- Failures, compile errors and totals are kept. Download lines, progress and passed tests are removed.
- Source code (`git diff`, `git show`, `git blame`, `cat`) and search results are divided into pages instead of shortened. Exceptions: changes in lock files are reduced to 10 lines, single lines are cut at 2000 characters (searches: 500), and matches in build and dependency folders are skipped and counted.
- Output below 1500 characters, and output that would become less than 20 percent shorter, is printed as it is. `git status` without options and `git log` without a format are the exception: they use a short form.
- Passwords, phone numbers, addresses and other sensitive data are masked before Kiro reads the output.
- Commands that change a repository, publish or start a server are left unchanged.

This is an independent project. It is not affiliated with or endorsed by Kiro or Amazon. The idea is inspired by [RTK](https://github.com/rtk-ai/rtk).

## Requirements

- Windows 11, Node.js 18 or later
- Kiro IDE 1.4.236 or later (older versions: see `--deny` below)
- Git for Windows, which provides `git`, `ls`, `find` and `grep`

## Install

```bat
cd C:\tools
git clone https://github.com/KienNT792/kiro-token-killer
cd kiro-token-killer
npm install -g .
ktk doctor
```

Keep the folder: the installed command and the Kiro hook use it, and `ktk update` updates it.

## Set up Kiro

1. Select **Command Prompt** as the default terminal profile in Kiro (command palette: `Terminal: Select Default Profile`).
2. Install for all your projects:

   ```bat
   ktk install -g kiro --terminal
   ```

   `--terminal` changes one Kiro setting. Without it, Kiro loses the output of every command that takes longer than one second, see [Command Prompt in Kiro](#command-prompt-in-kiro).

   Or the hook for one project only:

   ```bat
   cd C:\path\to\project
   ktk install kiro
   ```

3. Restart Kiro.

| Scope | Files |
|---|---|
| Terminal (`--terminal`) | one line in `%APPDATA%\Kiro\User\settings.json` |
| Global (`-g`) | `%USERPROFILE%\.kiro\hooks\ktk.json`, `%USERPROFILE%\.kiro\steering\ktk.md` |
| Project | `.kiro\hooks\ktk.json`, `.kiro\steering\ktk.md` |

Use one scope, not both: Kiro runs global and project hooks side by side, so the second one only adds start-up time.

With a Kiro IDE older than 1.4.236, add `--deny`. The hook then blocks a supported command and tells the agent to run the `ktk` form.

The generated hook contains your local install path, so do not commit a project's `.kiro/hooks/ktk.json`. If you move the `ktk` folder, run `npm install -g .` in the new folder and then `ktk update --refresh`.

## Commands

| Command | Purpose |
|---|---|
| `ktk <tool> [args]` | Run a tool and shorten its output. Also accepts `ktk npx jest` and similar. A command without a filter runs unfiltered |
| `ktk raw <command> [args]` | Run a command without filtering. Sensitive data is still masked |
| `ktk show <id> [<from>-<to>]` | Show hidden lines of an earlier output |
| `ktk show <id> raw [<from>-<to>]` | Show the unfiltered output |
| `ktk rewrite "<command>"` | Show what the hook would run |
| `ktk install [-g] kiro [--deny] [--dry-run]` | Set up Kiro for this project, or for all projects with `-g` |
| `ktk install -g kiro --terminal` | Also make Command Prompt in Kiro report when a command has ended |
| `ktk uninstall [-g] kiro [--dry-run]` | Remove that setup |
| `ktk uninstall --all [--dry-run]` | Remove every setup and all `ktk` data |
| `ktk update [--check \| --refresh]` | Get the newest version and refresh every setup |
| `ktk doctor` | Show detected tools, the mode, the masking state and the hooks |
| `ktk gain` | Show estimated savings (bytes divided by 4). This is not a saving of costs, see [Does it save credits?](#does-it-save-credits) |
| `ktk gain --recovery` | Show how often output had to be fetched again |

## Configuration

Optional file `%USERPROFILE%\.ktk\config.json`:

```json
{
  "mode": "filter",
  "shell": "cmd",
  "java": 17,
  "maven": {
    "home": "C:/Program Files/JetBrains/IntelliJ IDEA/plugins/maven/lib/maven3",
    "settings": "C:/Users/me/.m2/settings.xml"
  },
  "jdks": { "8": "C:/Java/jdk8", "17": "C:/Java/jdk-17" }
}
```

`shell` is `cmd` or `other`. Leave it out normally: `ktk` reads the default terminal profile from the Kiro settings.

`mode` is `filter` (default) or `mask-only`. In the mode `mask-only`, `ktk` runs the command as typed, prints the complete output and only masks sensitive data.

Optional file `.ktk.json` in a project. Only `java` and `mode` are read:

```json
{ "java": 8, "mode": "mask-only" }
```

Maven is taken from `maven.home`, then the newest IntelliJ IDEA, then `MAVEN_HOME`, then PATH. `mvnw` is never run, because recent `mvnw.cmd` scripts call PowerShell. The JDK is selected from `pom.xml` or `build.gradle`.

## Supported commands

| Tool | Rewritten automatically |
|---|---|
| `git` | `status`, `diff`, `log`, `show`, `fetch`, `blame`, `ls-files`, `branch` (list only) |
| `mvn` | compile, test, package, verify, install, `dependency:tree`, `dependency:list` |
| `gradle` | build, test, check, classes, assemble, compile, lint, dependencies |
| `npm` | also with `--prefix <folder>`: `test`, `ci`, `install`, `ls`, `run build*`, `run test*`, `run lint*` |
| `ng` | `build`, `lint`, `test --watch=false` |
| `jest` | all except watch mode |
| `vitest` | `run` |
| `tsc` | all except watch mode |
| `eslint` | all |
| `prettier` | `--check`, `--list-different` |
| `pytest` | all except `--pdb`, `--trace`, `-s` |
| `mypy` | all |
| `ruff` | `check`, `format` |
| `pip` | `install`, `list`, `show` |
| `ls` | all |
| `tree` | `tree [folder]`, `tree -L <n> [folder]` |
| `dir` | `dir /s /b [folder\][pattern]` |
| `cat` | one file, also as `type <file>` |
| `find` | Unix syntax without `-exec` or `-delete` |
| `grep` | recursive search, without `.git` and `node_modules` |
| `findstr` | with `/s` |
| `rg` | all |

For build, test and lint tools, the endings `2>&1`, `2>nul`, `| head`, `| tail` and `| more` are dropped, because `ktk` already shortens the output. Commands with any other pipe or redirect, with `^`, or with JSON output are not rewritten.

Good to know:

- Maven, Gradle and Python print UTF-8 through `ktk`, so Vietnamese text stays readable, also on JDK 8.
- Gradle hides assertion messages of failed tests by default. `ktk` then suggests `-i` and shortens that output, too.
- For Spring Boot start failures, the description and action are kept and framework stack frames are removed.
- Git file names such as `tiếng Việt.txt` are printed as text instead of octal codes.

## Long lists and hidden lines

File lists are printed as a tree, so that long Java package folders appear only once:

```text
src/main/java/com/acme/order/
 constant/
  AppContext.java
  Application.java
 dto/request/
  OrderRequest.java
[ktk: 3 paths as a tree]
```

When many tests fail with the same error, the error is printed once, followed by the names of all other tests:

```text
[ktk: the same error in 401 more tests:]
  org.jsoup.select.CssTest: firstChild, lastChild, root
```

Search results print each file name once, above its matches. When lines are hidden, a marker shows which ones, and the last line names the command that prints them:

```text
… lines 401-640 hidden …
[ktk: lines 401-640 of 640 hidden; show them: ktk show k7f3 401-640]
```

`ktk show` prints at most 400 lines per call and does not run the original command again.

Saved outputs are temporary:

- `ktk` stores an output only when its last line names a `ktk show` command, and only the part that this command needs.
- An output is deleted after 24 hours, when 50 newer ones exist, or when all outputs together exceed 50 MiB. Every tool command (such as `ktk mvn`) and `ktk show` clean up.
- The same output is stored once. Clean-up needs one of these commands, so the last outputs stay on disk if you stop using `ktk`. `ktk uninstall --all` deletes them.

This applies to shell commands only. Results of Kiro's built-in search tools do not pass through `ktk`.

## Masking of sensitive data

`ktk` replaces sensitive values before it prints or saves anything, and tells the agent with one line:

```text
DB_PASSWORD=[MASKED:password]
customer phone=[MASKED:phone]
[ktk: masked password x1, phone x1]
```

| Type | What is masked |
|---|---|
| `password` | passwords, passphrases, PIN and OTP numbers, passwords in URLs and connection strings |
| `secret` | secrets, tokens, API keys, private keys, JWT, cookies, `Authorization` headers |
| `phone`, `email` | named fields, Vietnamese mobile numbers and email addresses anywhere |
| `address`, `name`, `birthday` | named fields such as `address`, `fullName`, `dob`, and Vietnamese addresses with at least two parts such as `phường ..., quận ...` |
| `id`, `account` | named fields such as `cccd`, `taxCode`, `accountNumber`, and valid card numbers anywhere |

Values of sensitive environment variables, and of such entries in the `.env*` files of the current folder, are masked wherever they appear. Masking cannot be turned off, not even with `ktk raw` or `KTK_DISABLED=1`.

Add company rules in `%USERPROFILE%\.ktk\masking.json`. Keep this file out of public repositories:

```json
{
  "keys": { "account": ["custody code"] },
  "patterns": [{ "type": "employee", "regex": "EMP\\d{5}" }]
}
```

`custody code` also matches `custodyCode` and `CUSTODY_CODE`. If the file is invalid, `ktk` runs no command. `ktk doctor` shows the state.

Limits:

- Only output that passes through `ktk` is masked. Kiro's own file and search tools, MCP servers, your prompts, and commands that are not rewritten (`set`, `curl`, `mvn spring-boot:run`, commands with other pipes) are not covered. Add `.env*`, `*.pem` and `*.key` to `.kiroignore`.
- A name, address or landline number in free text without a field name is not recognized, and neither is a value in a table column, for example `| password | abc |`. This is not a replacement for a data loss prevention system.
- Some harmless values with a sensitive name are masked, too, for example a parser variable `lastToken = "?x"`.
- `ktk raw` prints complete lines, so a prompt without a line break is not visible.

## Does it save credits?

That is not proven yet. Published measurements of a similar tool found that removing output did not reliably lower the costs, because an agent that misses something runs the command again ([arXiv 2607.12161](https://arxiv.org/abs/2607.12161), [JetBrains](https://blog.jetbrains.com/ai/2026/07/rtk-claude-code-token-savings/), [GitHub](https://github.blog/ai-and-ml/github-copilot/how-we-make-ai-coding-more-cost-efficient-without-sacrificing-task-quality/)). Version 1.0.0 therefore removes only what is certainly noise.

The folder [`bench`](bench/README.md) contains an offline benchmark on five public projects and an A/B measurement with real Kiro credits. If the credits are not lower for your work, use the mode `mask-only`.

## Command Prompt in Kiro

Kiro has two known problems with Command Prompt, and `ktk` works around both:

| Problem | What `ktk` does |
|---|---|
| Kiro reads the output one second after it has sent a command, so longer commands return nothing and exit code -1 ([#11227](https://github.com/kirodotdev/Kiro/issues/11227)) | `ktk install -g kiro --terminal` sets a special `PROMPT` for the terminals of Kiro. It contains invisible marks that tell Kiro when a command has ended. `ktk` adds the start and the exit code |
| Kiro runs `cd "<folder>" ; <command>`, which is PowerShell syntax and fails ([#8658](https://github.com/kirodotdev/Kiro/issues/8658)) | The hook changes it to `cd /d "<folder>" && <command>` |

Therefore commands in Kiro can look like this. You never type it yourself:

```bat
ktk mark & cd /d "D:\shop" && node build.js & call ktk done %^errorlevel%
```

`ktk doctor`, run by the agent in Kiro, shows the state in the line `kiro terminal`. It must end with `(active here)`. If you use a portable Kiro, set `"shell": "cmd"` in `config.json` and add the setting yourself.

The marks are tested with real terminals of Visual Studio Code, on which Kiro is based, see [`bench/terminal`](bench/terminal). To remove the setting, run `ktk uninstall -g kiro`.

## Troubleshooting

- A command returns nothing in Kiro: ask the agent to run `ktk doctor` and look at `kiro terminal`.
- The hook does nothing: look at `%USERPROFILE%\.ktk\hook-debug.log`. Set `KTK_DEBUG=1` to log complete payloads.
- Only stop shortening: set `"mode": "mask-only"` in `config.json`.
- Turn the hook off: set `KTK_DISABLED=1` and restart Kiro. Tools started with `ktk`, such as `ktk mvn`, then print their complete output, still masked.
- Logs in `%USERPROFILE%\.ktk` can still contain confidential build output, although sensitive data is masked. Do not share them.

## Update

```bat
ktk update --check
ktk update
```

`--check` lists the new commits and changes nothing. `ktk update` needs an installation from a git clone. It only fast-forwards the clone, and stops without changes when the clone has local changes or local commits, or when the new version needs a newer Node.js. Then it rewrites the hook and steering files of every setup and keeps the `--deny` option. Your own edits in `.kiro\steering\ktk.md` are replaced.

Without a git clone, download the new version, run `npm install -g .` in its folder, and then `ktk update --refresh`.

Start a new Kiro session after an update. `ktk` never checks for updates by itself.

`ktk update` follows the branch `main`, so it also installs release candidates. To go back to an earlier version, see [Going back](docs/release-candidate.md#going-back).

## Uninstall

Remove everything:

```bat
ktk uninstall --all
npm uninstall -g kiro-token-killer
```

Run the commands in this order. `ktk uninstall --all` removes the global setup, the setup of the current project and of every project where `ktk install kiro` was used, and the configuration, statistics and logs in `%USERPROFILE%\.ktk`. Add `--dry-run` to see the list first. Files that `ktk` did not create are kept.

## Development

`npm test` runs all tests. The specification is in `.kiro/specs/kiro-token-killer`. Pushing to a branch `release/**` runs the unit tests, and the offline benchmark when `src` or `bench` changed, on Windows.
