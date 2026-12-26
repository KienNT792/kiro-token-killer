# Kiro Token Killer (`ktk`)

## What it does

`ktk` runs a developer command on Windows, shortens its output before Kiro reads it, keeps the exit code, and saves the full output when information was removed. A Kiro `PreToolUse` hook turns `mvn test` into `ktk mvn test` automatically.

- No dependencies, no network calls, no PowerShell.
- Failures, compile errors and totals are kept. Download lines, progress and passed tests are removed.
- Commands that change a repository, publish or start a server are left unchanged.

This is an independent project. It is not affiliated with or endorsed by Kiro or Amazon. The idea is inspired by [RTK](https://github.com/rtk-ai/rtk).

## Requirements

- Windows 11, Node.js 18 or later
- Kiro IDE 1.4.236 or later (older versions: see `--deny` below)
- Git for Windows, which provides `git`, `ls`, `find` and `grep`

## Install

```bat
cd C:\tools\kiro-token-killer
npm install -g .
ktk doctor
```

## Set up a project

1. Select **Command Prompt** as the default terminal profile in Kiro.
2. Run:

   ```bat
   cd C:\path\to\project
   ktk init
   ```

3. Start a new Kiro session.

With a Kiro IDE older than 1.4.236, run `ktk init --deny`. The hook then blocks a supported command and tells the agent to run the `ktk` form.

The generated hook contains your local install path, so do not commit `.kiro/hooks/ktk.json`.

## Commands

| Command | Purpose |
|---|---|
| `ktk <tool> [args]` | Run a tool and shorten its output |
| `ktk raw <command> [args]` | Run a command without filtering |
| `ktk rewrite "<command>"` | Show what the hook would run |
| `ktk init [--deny] [--dry-run]` | Write the hook and the steering file |
| `ktk doctor` | Show detected tools |
| `ktk gain` | Show estimated savings (bytes divided by 4) |

## Configuration

Optional file `%USERPROFILE%\.ktk\config.json`:

```json
{
  "java": 17,
  "maven": {
    "home": "C:/Program Files/JetBrains/IntelliJ IDEA/plugins/maven/lib/maven3",
    "settings": "C:/Users/me/.m2/settings.xml"
  },
  "jdks": { "8": "C:/Java/jdk8", "17": "C:/Java/jdk-17" }
}
```

Optional file `.ktk.json` in a project. Only `java` is read:

```json
{ "java": 8 }
```

Maven is taken from `maven.home`, then the newest IntelliJ IDEA, then `MAVEN_HOME`, then PATH. `mvnw` is never run, because recent `mvnw.cmd` scripts call PowerShell. The JDK is selected from `pom.xml` or `build.gradle`.

## Supported commands

| Tool | Rewritten automatically |
|---|---|
| `git` | `status`, `diff`, `log`, `show`, `fetch`, `branch` (list only) |
| `mvn` | compile, test, package, verify, install, `dependency:tree`, `dependency:list` |
| `gradle` | build, test, check, classes, assemble, compile, lint, dependencies |
| `npm` | `test`, `ci`, `install`, `ls`, `run build*`, `run test*`, `run lint*` |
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
| `cat` | one file, also as `type <file>` |
| `find` | Unix syntax without `-exec` or `-delete` |
| `grep` | recursive search |
| `rg` | all |

Commands with a pipe, a redirect or `^` are not rewritten.

## Troubleshooting

- The hook does nothing: look at `%USERPROFILE%\.ktk\hook-debug.log`. Set `KTK_DEBUG=1` to log complete payloads.
- Turn everything off: set `KTK_DISABLED=1`.
- Logs in `%USERPROFILE%\.ktk` can contain confidential build output. Do not share them.

## Uninstall

```bat
npm uninstall -g kiro-token-killer
```

Then delete `.kiro\hooks\ktk.json` and `.kiro\steering\ktk.md` in each project.

## Development

`npm test` runs all tests. The specification is in `.kiro/specs/kiro-token-killer`.
