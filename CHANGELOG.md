# Changelog

## 1.0.0-rc.3 (2026-12-28)

### Fixed

- A command without output, such as `mvn -q -DskipTests compile`, returned nothing at all, so the agent could not tell a success from a lost result. `ktk` now prints `[ktk: ok, exit code 0, no output]`, the exit code of a failure, or `[ktk: no matches]` for a search. This applies to both modes.
- `node bench\ab.js` uses the Maven of IntelliJ, and works with downloaded zip files when Git cannot reach GitHub.
- `node bench\ab.js report` printed an error after the report.

### Added

- `node bench\ab.js auto` measures with your own Java and Angular repositories. It only needs their paths: it creates the tasks, opens Kiro and leads through all runs, see `bench/README.md`.

## 1.0.0-rc.2 (2026-12-28)

Fixes the first test on a company laptop with Kiro IDE and Command Prompt.

### Fixed

- Commands such as `grep` returned no output in Kiro when they took longer than one second. `ktk install -g kiro --terminal` enables end marks in Command Prompt, so that Kiro waits and receives the output and the exit code of every command.
- Kiro ran `cd "<folder>" ; <command>`, which fails in Command Prompt. The hook changes it to `cd /d "<folder>" && <command>`, also when the agent writes it.
- `ktk npx jest` failed with "unsupported command". Wrappers such as `npx`, `npx --yes` and `python -m` are accepted, and a command without a filter runs unfiltered.

### Added

- `ktk doctor` shows how Kiro runs commands (`kiro terminal`).
- A command that runs longer than 0.7 seconds in a terminal without marks prints a notice instead of nothing.
- Setting `shell` in `config.json`.
- A test with real terminals of Visual Studio Code, see `bench/terminal`.

### Changed

- `grep` also skips `.gradle`, `.angular`, `__pycache__` and `.venv`.

## 1.0.0-rc.1 (2026-12-26)

Release candidate. Open points: the hook in a real Kiro IDE and lower credits are not confirmed yet, see [docs/release-candidate.md](docs/release-candidate.md).

### Added

- Mode `mask-only`: the command runs as typed, the complete output is printed, only sensitive data is masked. Set it in `config.json` or `.ktk.json`.
- `ktk gain --recovery` shows how often shortened output had to be fetched again.
- `ktk doctor` shows the mode.
- Tests that fail with the same error are printed once, and the other tests are named (Maven, Gradle, pytest).
- Offline benchmark on five public projects and an A/B measurement with Kiro credits, see [bench/README.md](bench/README.md).

### Changed

- `git diff`, `git show`, `git blame` and `cat` keep every line and are divided into pages. Changes in lock files are still reduced to 10 lines.
- Searches keep every match outside build and dependency folders. Before, only 10 matches per file and 100 in total were shown.
- Output below 1500 characters, and output that would become less than 20 percent shorter, is printed unchanged.
- File lists show 400 instead of 200 lines per page.

### Fixed

- pytest: the failing line was hidden behind long parameter lists.
- Maven: stack frames of the project were removed when its package looked like a framework, for example `org.springframework.samples`.
- `ktk` could wait for a background process that kept the output open, such as the Gradle daemon.

## 0.7.0 (2026-12-26)

- Sensitive data is masked in every output, saved file, debug log and error message. Company rules can be added in `masking.json`.
- Saved outputs of earlier versions, which were not masked, are deleted.

## 0.6.0 (2026-12-26)

- Saved outputs expire after 24 hours, 50 outputs or 50 MiB. Only what the last line of an output names is stored.

## 0.5.0 (2026-12-26)

- Path lists are printed as a tree. Hidden lines are marked with their numbers, and `ktk show` prints them.

## 0.4.0 (2026-12-26)

- More real-world cases for every supported command.

## 0.3.0 (2026-12-26)

- `ktk update` with `--check` and `--refresh`.

## 0.2.0 (2026-12-26)

- `ktk install` and `ktk uninstall` for one project or for all projects.

## 0.1.0 (2026-12-26)

- First version: Kiro hook, filters for Git, Maven, Gradle, npm, Angular, test, lint, Python and file tools.
