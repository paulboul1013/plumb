# Feature lane

New or changed behavior that one session can hold. You own the design. Choose delegation by rigor and independent workstreams.

1. **Ground.** Read the glossary and the ADRs in the area. Map the entry points, the callers, the tests that cover them, and the check commands. Send an Explore subagent when the map needs more than a few files.
2. **Align.** Run `align` at the rigor's depth. The output is one paragraph of goal, a numbered acceptance list, and an out-of-scope list. Run `domain` when a term was resolved or a hard-to-reverse choice was made.
3. **Design.** Run `design`. Name the data shape and its organizing structure, the module interface, and the seams the tests will use. Get the user's yes on the seams at Standard and Strict. When the acceptance list is clear before Align's last round, draft the seams first and ask both in that round, so one yes covers them.
4. **Plan the throughput.** Write four lines: the blocking first steps, the workstreams that touch disjoint files, the shared state and how you split it, and the smallest safe decomposition. One builder is often right. Say why.
5. **Build.** Run `implement` with the acceptance list and the seams. Use [execution rules](../EXECUTION.md) for Standard and Strict. For a delegated slice give the builder file paths, shape, seams and success criteria. For a local slice, keep independent review at Standard or higher. The remaining builder instructions apply only to delegated slices. The brief says the parent reviews, so the builder skips `review` and the lane's Review step runs it once. Review separation is the point, so do not skip it to save lines. The builder runs in its own worktree and commits on its own branch. On Claude Code its worktree starts from `origin/<default-branch>`. On Codex the parent creates it at the base commit. Commit anything it must build on, name `git rev-parse HEAD` as the base in the brief, then merge its branch into yours. When a builder stops without a report, resume it from its last checkpoint, as the execution rules say.
6. **Prove.** Run `prove` on the surface a user touches.
7. **Review.** Run `review` against the acceptance list as the spec. Fix each finding, then prove again.
8. **Deliver.** Run `deliver`.

**Reply.** What the user of the code can now do, the shape you chose and the one you rejected, the proof output, and open decisions.
