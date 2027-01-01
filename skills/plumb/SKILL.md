---
name: plumb
description: Route an engineering task to the right lane and rigor before work starts. Use at the start of any code change, bug, refactor, design question, investigation, or multi-session build, when the user asks to implement a whole spec, and for /plumb.
---

# Plumb

Classify before acting. On Codex read [CODEX.md](CODEX.md).

Use `docs/agents/plumb.md` for tracker, checks, run surface and glossary. Verify state claims against the repo. Pre-HEAD claims are historical. If the file is absent, infer from scripts, build files, CI and agent instructions. Run CI checks or the fullest suite. After classification print inferred values with sources and suggest `/plumb:setup` once at finish.

Use the first domain glossary in `GLOSSARY-MAP.md`, `GLOSSARY.md`, `CONTEXT.md`, `docs/glossary*` or paths named in project instructions. Create `GLOSSARY.md` only if none exists.

## 1. Pick the lane

First match wins. Direct requires one mechanical file edit, S, two-way, obvious check, no design choice or action gate. Exclude auth, security, payments, migrations and public contracts. If unsure, skip Direct.

| Signal | Lane | Steps |
| --- | --- | --- |
| Read-only inquiry, with no experiment or change requested. | Investigate | [lanes/investigate.md](lanes/investigate.md) |
| The requested result is experimental evidence or a disposable demo. Skip this row when a working product change is required. | Prototype | [lanes/prototype.md](lanes/prototype.md) |
| All Direct conditions hold. | Direct | Make the change, run the closest check, show its output. |
| Correct an existing defect (including a public API typo), regression, slowdown or flake. A breaking fix is still a Bug. | Bug | [lanes/bug.md](lanes/bug.md) |
| The structure changes and the behavior must not. | Refactor | [lanes/refactor.md](lanes/refactor.md) |
| Deliver new or intentionally changed behavior in one session, even if choosing a design or running an experiment first. | Feature | [lanes/feature.md](lanes/feature.md) |
| More than one session of work, or the destination is not clear yet. | Epic | [lanes/epic.md](lanes/epic.md) |

## 2. Set the rigor

- **Size.** S stays inside one module. M crosses a module boundary or changes a signature other files call. L spans several subsystems or sessions.
- **Change door.** Two-way if reverting restores state. One-way for irreversible changes, applied migrations, consumed formats or public APIs, shipped sends or publishing, auth, security or money code. Only size and this door set rigor.
- **Design door.** For hard-to-change schemas, APIs, formats, permission models or shared names, compare two or three designs at any rigor and offer an ADR through `domain`.
- **Action door.** Stop and ask before irreversible actions (§4), regardless of rigor. Prefer disposable copies. Adding a button for an existing permission-checked delete API is reversible. Deleting real data during proof is gated.

For PRs to repos you do not own, run `review` at Standard or higher.

| Size | Two-way change door | One-way change door |
| --- | --- | --- |
| S | Light | Standard |
| M | Standard | Strict |
| L | Strict | Strict |

| Dial | Light | Standard | Strict |
| --- | --- | --- | --- |
| Align | Restate the goal in one sentence. | `align` on the open decisions only. | `align` over the whole design tree, with `domain`. |
| Design | Name the data shape. | `design` with one shape. | `design` with two or three competing shapes. |
| Tests | Run the closest existing check. | Test-first at the agreed seams, as `implement` says. | The same, plus a characterization pin before any edit. |
| Proof | Run it once and show the output. | `prove` on the real surface. | `prove`, plus the same scenario on the base branch. |
| Review | Read your own diff. | `review` on Spec, plus Correctness for code or Standards for `.md` prose. | `review` on Standards, Spec, and Proof, plus the adversarial panel. |

First output, before editing (name all applicable doors):

```
lane: Feature · rigor: Standard (M, two-way) · design door: no · action door: none · why: changes a shared signature
```

Reclassify and explain when evidence changes.

### Joining a task already in progress

Before starting, show prior facts with evidence, written user decisions with sources, other user decisions, your assumptions and draft code. Keep facts. Include written decisions in the goal for final confirmation. Reconfirm other choices in one `align` round, recommending prior user answers. Design and review can revise drafts. Mark `done-before-plumb: <evidence>` only after confirmation.

## 3. Open the todolist

Start with the lane steps verbatim, then task items. Use the task tool or a scratch `todo.md` outside the repo (report its full path). Announce each completed step and next step. Reserve the checklist for the final reply. Record `skip: <reason>` or `adjusted: <change>, <why>` instead of claiming completion.

### Subagents

At Standard and Strict, use `plumb:plumb-builder` for code and independent `plumb:plumb-reviewer` contexts per axis. Always start fresh, never fork. Follow session and user delegation limits. If forbidden, implement locally and review each axis in a fresh context with only diff, sources and `${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/agents/plumb-reviewer.md`. Report adjustments.

Builders commit green slices with `Green:` and `Next:` in the body. For a missing report, run `node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/worktree-check.mjs" <worktree>`, inspect `git log <base>..<branch>`, rerun the last checkpoint's `Green:` and resume from `Next:`. Never rely on uncommitted drafts.

## 4. Decide who answers each question

Look up facts (delegate wide searches where allowed). Test empirical questions or use Prototype. Ask the user only about decisions they own, through `align` with a recommendation. When unattended, use and disclose reversible defaults.

Always stop and ask before an irreversible action: a force-push to a shared branch, a deploy, a data deletion, a message to a customer or another person, a merge.

## 5. Finish

Require real artifact proof and no unresolved review findings. Always run `review` at Standard or Strict, including its fix verification rules. After merging a builder, use `record.mjs` in the main checkout to rerun proof or save pasted output via `<slug> <name> --note`. Label which. Never store evidence in disposable worktrees.

Start the final reply with classification. Include impact, decisions and rationale, proof output, `.plumb/<slug>/evidence/`, remaining questions and the checked lane list. Resolve any missing step or reason first. Flag confidence lost to adjustments or skips.

## 6. Log your own failures

When you fix a mistake you made, log it right then:

```bash
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/failure-log.mjs" add --context "..." --cause "..." --fix "..." --lane <lane> --skill <skill> --tag <kind>
```

Log your own errors caught by users, checks, proof or review, including discarded approaches. Exclude pre-existing failures, flakes and changed requests. Describe context, cause and fix in the user's language for `/plumb:retro`.

## Skills

Lane skills:

- `align`
- `domain`
- `design`
- `spec`
- `tickets`
- `implement`
- `diagnose`
- `prove`
- `review`
- `deliver`
- `help` for usage questions or `/plumb:help` outside lanes.

User invocation only:

- `/plumb:setup`
- `/plumb:retro`
- `/plumb:ketchup`
