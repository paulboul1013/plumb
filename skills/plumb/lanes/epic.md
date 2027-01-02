# Epic lane

Work that one session cannot hold. The thinking stays in one context window. The building starts fresh per ticket.

Keep steps 1 to 4 in one unbroken context. Do not clear or compact until the tickets exist. If the window gets close to full first, compact at the nearest step boundary. When the user brings a finished spec with its tickets, start at step 5.

1. **Find the destination.** If you cannot yet say what done looks like, the work is foggy. Run `align` on the destination alone until you can state it in one or two lines, since it fixes the scope. Then run `align` breadth-first across the questions between here and there, not deep on one. Look up outside facts as the Investigate lane's [Outside sources](investigate.md#outside-sources) says. If the destination is already clear, skip to step 2.
2. **Align and model the domain.** Run `align` over the whole design tree, with `domain`. Settle runnable questions with the Prototype lane instead of debate.
3. **Write the spec.** Run `spec`.
4. **Cut the tickets.** Run `tickets`. Then run `node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/check-tickets.mjs" <tickets-dir>` for a local tracker, or `node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/check-tickets.mjs" --github <Repo> <spec-issue>` for a GitHub tracker, and fix every line it prints.
5. **Choose how to build.** For one ticket at a time, run `implement` per ticket and start a fresh session or subagent for each. For the whole graph in one run, follow [Build the graph in one run](#build-the-graph-in-one-run). Each ticket runs `review` on the Spec axis only, because step 6 covers the other axes.
6. **Review the whole.** Run `review` over the integration branch against the spec.
7. **Deliver.** Run `deliver`.
8. **Look back.** Suggest `/plumb:retro` to the user.

## Build the graph in one run

The tickets are a graph. The **frontier** is every ticket whose blockers are done. Keep it busy. Talk to builders through pointers (the spec path, the ticket path, the notes directory, the commits), and do not paste what a pointer already holds.

1. **Read the graph.** Run step 4's `check-tickets.mjs` command and stop on any error. The same command with `--frontier` lists the tickets ready now. Optionally, one Explore subagent writes notes on the relevant code and docs to a directory outside the repo that every builder can read. Create the integration branch.
2. **Split shared state.** Two frontier tickets that write the same file do not run in parallel. Split the file, or serialize those two, and say which.
3. **Fan out.** Spawn one `plumb:plumb-builder` subagent per frontier ticket, in the background, each in its own worktree on its own branch. Name the integration tip's commit as the base in each brief: on Claude Code the builder fast-forwards its worktree from `origin/<default-branch>`. On Codex the parent creates the worktree at that base. Each brief says this is one ticket of an Epic, so `implement` runs `review` on the Spec axis only, and tells the builder to merge the integration tip into its branch before reporting.
4. **Merge as they land.** You own every builder's work, and its "done" is a claim, not evidence. Read its diff and check its proof output yourself, then merge its branch into the integration branch. Re-run the full checks on the integration tip unless they are recorded for its SHA, and record each command, result, and SHA, so step 6 of the lane can reuse them. A red tip stops new merges until it is green.
5. **Close and advance.** Once the tip is green, close the merged ticket: set a local ticket to `done`. On a real tracker, name the config's `Repo` as the `spec` skill says, and on GitHub comment first and then close, as [GITHUB.md](../../setup/GITHUB.md) says. The frontier counts only closed or `done` tickets, so an open merged ticket holds back every ticket it blocks. Then spawn builders for the newly ready tickets.
6. **Finish.** When every ticket is done, go on to the lane's step 6, and give all its fixes to one fresh builder whose brief says the parent reviews. After step 7, close any ticket still open, then run `node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/worktree-check.mjs" <worktree>...` on the builder worktrees, then remove only the ones it prints `ok` for. `git worktree remove` exits 0 while it deletes ignored files such as `.env`, edits to files flagged skip-worktree or assume-unchanged, and commits only the worktree's HEAD reflog reaches. List each held worktree and its holds in the final reply, and never pass `--force`.

When a builder stops without a report, resume it from its last checkpoint, as [execution rules](../EXECUTION.md) say.

**Reply.** The spec link, the ticket graph with each ticket's state, the proof per ticket, and the decisions still open.
