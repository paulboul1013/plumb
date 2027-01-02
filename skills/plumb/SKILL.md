---
name: plumb
description: Route an engineering task to the right lane and rigor before work starts. Use at the start of any code change, bug, refactor, design question, investigation, or multi-session build, when the user asks to implement a whole spec, and for /plumb.
---

# Plumb

Classify before editing. Use project notes in `docs/agents/plumb.md`, verifying stale claims. Otherwise infer checks from CI and build files, cite sources and suggest `/plumb:setup`. Use the existing glossary (GLOSSARY-MAP.md, GLOSSARY.md, CONTEXT.md, docs/glossary* or configured path). Create one only if absent.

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
- **Action door.** Stop and ask before irreversible actions, regardless of rigor. Prefer disposable copies. Adding a button for an existing permission-checked delete API is reversible. Deleting real data during proof is gated.

For PRs to repos you do not own, run `review` at Standard or higher.

| Size | Two-way change door | One-way change door |
| --- | --- | --- |
| S | Light | Standard |
| M | Standard | Strict |
| L | Strict | Strict |

Print the classification first. Reclassify when evidence changes.

```
lane: Feature · rigor: Standard (M, two-way) · design door: no · action door: none · why: changes a shared signature
```

## 3. Execute

Load only the chosen lane and skills needed for its current step. On Codex consult [CODEX.md](CODEX.md) for plugin paths and worker setup.

- Direct or Light: stay local. State the goal and data shape. For Light use the lane steps at minimum depth. Run the closest check, demonstrate actual behavior, inspect your diff and show output. No delegation or extra skill reads unless a gate, failed check or unresolved decision needs them.
- Standard or Strict: read [EXECUTION.md](EXECUTION.md) before work. Keep independent review, even for small diffs. Strict pins behavior before edits and proves against the base.
- For reusable deterministic tests see [CHECKS.md](CHECKS.md). Always run live proof. For your own mistakes use [FAILURES.md](FAILURES.md).

Look up facts and test empirical questions. Ask user decisions through `align` with a recommendation. When unattended, disclose reversible defaults. Always stop and ask before irreversible actions including shared force pushes, deploys, data deletion, messages and merges.

Finish with classification, observed evidence, adjustments, skips and unresolved decisions. Never claim unverified work.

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
