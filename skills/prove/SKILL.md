---
name: prove
description: Show a change works by checking the real artifact on the surface a user touches, not a proxy, a self-report, or "it compiles". Use before declaring any task done, before a commit or PR, and whenever a lane step says prove.
---

# Prove

On Codex, resolve script paths and role briefs using [CODEX.md](../plumb/CODEX.md).

Check the real thing directly. Tests show the branches you thought of. A live run shows what the user gets.

## Pick the surface

First look for steps that already worked in this project:

```
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/verify-steps.mjs" find
```

- `steps:` names the project's steps file. Read it and follow it for the features your change touches: launch, check the instance, drive, save the evidence, clean up. When a step does not work, see [Keep the steps true](#keep-the-steps-true).
- `skill:` names a skill that has "verif" in its name and may be about something else. Read it. When it says how to launch or drive this app, follow it, together with the steps file if there is one. Otherwise ignore it.
- `none saved` with no skill to follow means you work it out. Read `docs/agents/plumb.md` for how to drive the app, and otherwise pick by what changed:

- A library or pure logic: the tests at the agreed seams, plus one call through the public interface with a real input.
- A CLI: run the command with real input and show stdout, stderr, and the exit code.
- A server or API: start it and hit the endpoint with curl. Show the response.
- A UI: drive it in a browser (the `run` skill, Playwright, or the repo's own driver) and take a screenshot of the changed state.
- Data or a migration: run it on a copy and read the rows back.

## Rules

- Show the command and its output. A claim without output is a guess.
- Script the check when you can, so a reviewer can re-run it. A one-off eyeball is weaker.
- Check each acceptance clause independently, including output and exit status. A correct message cannot compensate for a wrong status. Mark untested or wrong-surface claims inconclusive.
- When the check fails, suspect the check before the system. Confirm it can go red.
- A comparison, such as old against new or the base branch against yours, counts only after it has caught a known-bad change for each output it compares, and only when it refuses on missing input instead of reporting a match. The `diagnose` skill describes these controls.
- Red is a colour, not a measurement. An exception, an empty result, and a real mismatch all fail a check, so quote the failure's content, such as the assertion's diff, and confirm it is the disagreement you predicted.
- Before you report an action done (committed, pushed, merged, started, sent), read the real state back and check the exit code. Output cut by `| tail` or `| head`, and text you echoed yourself, prove nothing.
- Every number or behavior you write into an issue, a PR, a doc, or a reply must come from a command you ran on the real artifact in this session. Count the thing itself, not a proxy such as passing lines. A behavior you have not run goes out marked as untested, or not at all.
- Verify the process, not only the result. For each fact the proof relies on, name the record it came from, and confirm that record is the one the project's rules point at, not a paste or a file you never read.
- A subagent's "done" is not proof. Re-run its proof yourself or read its output.

## Record the evidence

Record each proof once. On Codex with Bash use the first command. Else use the second. Never replay a command just to recover a log.

```bash
bash "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/record.sh" <slug> <name> -- <command> [args...]
```

```
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/record.mjs" <slug> <name> -- <command> [args...]
```

Bash captures stdout and stderr separately. Treat `dirty-unverified` as evidence for inspection only, never as a reusable diff digest.

`<slug>` is the feature or ticket slug, and `<name>` names the check, such as `unit` or `cli-total`. It runs the command from the repo root, returns its output (Bash buffers it until exit), keeps its exit code, and saves `.plumb/<slug>/evidence/<time>-<name>*.log` with the command, the commit, the tree state, and the exit code above the output. The last stderr line prints the path. `.plumb/` stays out of git through `.git/info/exclude`. Save a screenshot under the same `.plumb/<slug>/evidence/` directory.

## Run against the base

Never swap files in the working checkout to reach the base. A restore can overwrite uncommitted edits, and a hung run leaves the swapped file in place. Run the base scenario in a throwaway worktree instead and wrap it in the recorder. The command can be any scenario, not only a test. When the scenario needs a file the base lacks, such as the new test, carry it in with `--with`:

```
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/record.mjs" <slug> base -- node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/run-at.mjs" <base> --with <test file> -- <test command>
```

Use `--timeout` to override 600 seconds. Ignored dependencies need `--link <path>`. Never link writable build outputs or anything leading back to sources (including editable installs). Symlink checks cannot catch every alias. For multiple runs use `--keep`, work in the printed path, then run the printed removal command. For long background proofs replace `<base>` with `--tree` to isolate tracked and untracked files from later edits. Build inside the snapshot because ignored files are absent.

## Save the steps

When `find` printed `none saved, save new steps in:`, no skill covered it, and you had to work out how to launch or drive the app, offer to keep what worked. Skip this when the proof was only a check command that `docs/agents/plumb.md` already lists. A subagent does not ask or write. It reports the steps to its parent.

1. After the proof passes, ask the user once whether to save the steps, and name the path that `find` printed. On a no, run `git config plumb.verifySteps no`, so no later session asks. When nobody answers, write nothing and say so in the final reply, even where the router says to take the recommended answer, because this adds a file to the user's project.
2. On a yes, write that file as [VERIFY-FORMAT.md](VERIFY-FORMAT.md) describes, from the commands that ran in this session and within the limits below.
3. Run the file from the top in a clean state, exactly as written: launch, check the instance, every feature, clean up. Confirm the evidence is still there afterwards, and fix what fails. A file that never ran is a draft, so do not hand it over.
4. Run `node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/verify-steps.mjs" check <file>` and fix what it reports, until it prints `ok`.

## Keep the steps true

First rule out setup failures (ports, dependencies, leftover state). Report product failures without weakening the check. For stale instructions, correct, rerun, refresh `Proven:`, run `check` and disclose the correction. Add newly proved features.

For saves and corrections:

- Subagents only report steps and drift to the parent.
- In another checkout's shared file, document only main-branch behavior. Report post-merge additions separately.
- For a hand-written `skill:` returned by `find`, propose edits and wait for approval.

## By rigor

At every rigor, an action door runs on a copy. Delete, deploy, or send only things you created for the proof. Touching anything else is an irreversible action, so stop and ask first.


- **Light.** One run on the closest surface.
- **Standard.** Every acceptance item checked on the real surface.
- **Strict.** Standard, plus the same scenario on the base branch to show the difference, run through `run-at` as [Run against the base](#run-against-the-base) says, plus every one-way change door exercised on a copy first.

## Output

A short block per acceptance item: the item, the command or steps, the output or screenshot path, the evidence log path, and pass or fail.
