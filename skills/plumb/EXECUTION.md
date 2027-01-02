# Standard and Strict execution

| Dial | Light | Standard | Strict |
| --- | --- | --- | --- |
| Align | Restate the goal in one sentence. | `align` on the open decisions only. | `align` over the whole design tree, with `domain`. |
| Design | Name the data shape. | `design` with one shape. | `design` with two or three competing shapes. |
| Tests | Run the closest existing check. | Test-first at the agreed seams, as `implement` says. | The same, plus a characterization pin before any edit. |
| Proof | Run it once and show the output. | `prove` on the real surface. | `prove`, plus the same scenario on the base branch. |
| Review | Read your own diff. | `review` on Spec, plus Correctness for code or Standards for `.md` prose. | `review` on Standards, Spec, and Proof, plus the adversarial panel. |

### Joining a task already in progress

Before starting, show prior facts with evidence, written user decisions with sources, other user decisions, your assumptions and draft code. Keep facts. Include written decisions in the goal for final confirmation. Reconfirm other choices in one `align` round, recommending prior user answers. Design and review can revise drafts. Mark `done-before-plumb: <evidence>` only after confirmation.

## 3. Open the todolist

Start with the lane steps verbatim, then task items. Use the task tool or a scratch `todo.md` outside the repo (report its full path). Announce each completed step and next step. Reserve the checklist for the final reply. Record `skip: <reason>` or `adjusted: <change>, <why>` instead of claiming completion.

### Subagents

At Standard, keep a single reversible workstream local unless isolation materially helps. Delegate independent, disjoint slices only when parallel work saves more than briefing and merge costs. Use isolated `plumb:plumb-builder` workers for Strict, one-way changes and Epic tickets. Keep independent `plumb:plumb-reviewer` contexts per required axis at Standard and Strict, including when the parent wrote the code. Always start fresh, never fork. Follow session and user delegation limits. If forbidden, implement locally and review each axis in a fresh context with only diff, sources and `${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/agents/plumb-reviewer.md`. Report adjustments.

Builders commit green slices with `Green:` and `Next:` in the body. For a missing report, run `node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/worktree-check.mjs" <worktree>`, inspect `git log <base>..<branch>`, rerun the last checkpoint's `Green:` and resume from `Next:`. Never rely on uncommitted drafts.

## 5. Finish

Require real artifact proof and no unresolved review findings. Always run `review` at Standard or Strict, including its fix verification rules. After merging a builder, use `record.mjs` in the main checkout to rerun proof or save pasted output via `<slug> <name> --note`. Label which. Never store evidence in disposable worktrees.

Start the final reply with classification. Include impact, decisions and rationale, proof output, `.plumb/<slug>/evidence/`, remaining questions and the checked lane list. Resolve any missing step or reason first. Flag confidence lost to adjustments or skips.
