---
name: prove
description: Show a change works by checking the real artifact on the surface a user touches, not a proxy, a self-report, or "it compiles". Use before declaring any task done, before a commit or PR, and whenever a lane step says prove.
---

# Prove

On Codex, resolve script paths and role briefs using [CODEX.md](../plumb/CODEX.md).

Check the real thing directly. Tests show the branches you thought of. A live run shows what the user gets.

## Pick the surface

Read `docs/agents/plumb.md` for how to drive the app. Otherwise pick by what changed:

- A library or pure logic: the tests at the agreed seams, plus one call through the public interface with a real input.
- A CLI: run the command with real input and show stdout, stderr, and the exit code.
- A server or API: start it and hit the endpoint with curl. Show the response.
- A UI: drive it in a browser (the `run` skill, Playwright, or the repo's own driver) and take a screenshot of the changed state.
- Data or a migration: run it on a copy and read the rows back.

## Rules

- Show the command and its output. A claim without output is a guess.
- Script the check when you can, so a reviewer can re-run it. A one-off eyeball is weaker.
- Wrong surface or inconclusive is not a pass. Say so plainly.
- When the check fails, suspect the check before the system. Confirm it can go red.
- A comparison, such as old against new or the base branch against yours, counts only after it has caught a known-bad change for each output it compares, and only when it refuses on missing input instead of reporting a match. The `diagnose` skill describes these controls.
- Red is a colour, not a measurement. An exception, an empty result, and a real mismatch all fail a check, so quote the failure's content, such as the assertion's diff, and confirm it is the disagreement you predicted.
- Before you report an action done (committed, pushed, merged, started, sent), read the real state back and check the exit code. Output cut by `| tail` or `| head`, and text you echoed yourself, prove nothing.
- Every number or behavior you write into an issue, a PR, a doc, or a reply must come from a command you ran on the real artifact in this session. Count the thing itself, not a proxy such as passing lines. A behavior you have not run goes out marked as untested, or not at all.
- Verify the process, not only the result. For each fact the proof relies on, name the record it came from, and confirm that record is the one the project's rules point at, not a paste or a file you never read.
- A subagent's "done" is not proof. Re-run its proof yourself or read its output.

## Record the evidence

The parent runs each proof command through the recorder, so the output survives a cleared temp dir:

```
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/record.mjs" <slug> <name> -- <command> [args...]
```

`<slug>` is the feature or ticket slug, and `<name>` names the check, such as `unit` or `cli-total`. It runs the command from the repo root, streams its output as usual, keeps its exit code, and saves `.plumb/<slug>/evidence/<time>-<name>.log` with the command, the commit, the diff digest, and the exit code above the output. The last stderr line prints the path. `.plumb/` stays out of git through `.git/info/exclude`. Save a screenshot under the same `.plumb/<slug>/evidence/` directory.

## Run against the base

Never swap files in the working checkout to reach the base. A restore can overwrite uncommitted edits, and a hung run leaves the swapped file in place. Run the base scenario in a throwaway worktree instead and wrap it in the recorder. The command can be any scenario, not only a test. When the scenario needs a file the base lacks, such as the new test, carry it in with `--with`:

```
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/record.mjs" <slug> base -- node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/run-at.mjs" <base> --with <test file> -- <test command>
```

`run-at` keeps the command's exit code, kills it after `--timeout` seconds (600 by default), and removes the worktree afterwards. The worktree has no ignored files, so when the command needs an ignored folder, such as installed dependencies, share it with `--link <path>`. The link points at the original, so do not link a folder the command writes to, such as a build directory, or one that leads back to your sources, such as a Python environment with an editable install. `run-at` refuses a folder with such a symlink, but cannot see other kinds of link. To run several commands in one base worktree, add `--keep`, run them in the path it prints, then run the removal command it prints. Run a long background verification with `--tree` in place of `<base>`, so it runs against a snapshot of the current tree and later edits or rebuilds do not change what it sees. The snapshot holds tracked and untracked files but not ignored ones, so build inside it as part of the command.

## By rigor

At every rigor, an action door runs on a copy. Delete, deploy, or send only things you created for the proof. Touching anything else is an irreversible action, so stop and ask first.


- **Light.** One run on the closest surface.
- **Standard.** Every acceptance item checked on the real surface.
- **Strict.** Standard, plus the same scenario on the base branch to show the difference, run through `run-at` as [Run against the base](#run-against-the-base) says, plus every one-way change door exercised on a copy first.

## Output

A short block per acceptance item: the item, the command or steps, the output or screenshot path, the evidence log path, and pass or fail.
