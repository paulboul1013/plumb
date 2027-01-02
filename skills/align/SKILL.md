---
name: align
description: Interview the user about a plan, feature, or design until every decision they own is settled. Use before building anything whose intent is unclear, when the user says "grill me", or when a lane step says align.
---

# Align

Map decision dependencies. Look up facts (delegate wide searches only when permitted and worthwhile), blocking only dependent questions. Test empirical claims or use [Prototype](../plumb/lanes/prototype.md). Ask only for user decisions on scope, behavior, naming, risk or taste.

## Ask in rounds

In the last interactive round, reserve the final question for build confirmation, even with one open decision. Ask all decisions with settled prerequisites together. Cite project evidence for settled constraints. Do not reopen them as choices. Recompute after each round. Phrase questions so yes accepts your recommendation.

```
**Q1. <title>.** <the question, with the options if there are any>

Recommended: <your answer, and the reason in one sentence>
```

Use the interactive question tool when available. Give each decision a short title and two to four options with consequences. Label the first choice "(Recommended)". Allow multi-select only for compatible choices. Split calls at tool limits, prerequisites first. Otherwise use numbered text above.

## Ask decisions, never the process

Never request approval of lanes, skills or checklists. Cite decisions already settled by the request, spec or repo notes in the goal paragraph.

## Depth by rigor

- **Light.** One sentence restating the goal. Ask only if the restatement could be wrong in a way that changes the code.
- **Standard.** Only the decisions the change actually forks on.
- **Strict.** The whole tree. A branch the request, a spec, or notes in the repo already settle counts as visited when the goal paragraph states it with its source. Call the `domain` skill alongside, so each term and hard decision is written down as it settles.

## When the user is away

If the user said to run unattended, take each recommended answer and continue. Flag those answers in the final reply so the user can overturn them.

## Done

Present the goal, numbered acceptance criteria and exclusions. Include any `design` seam decision in the same round. Unless unattended, end with this question (the only one if everything else is settled):

> **Build this?** Once your choices above are applied, should implementation proceed? Recommended: Yes.

Wait for confirmation. A recommendation on an open choice is not approval to build.
