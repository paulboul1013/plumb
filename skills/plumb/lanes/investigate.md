# Investigate lane

Never edits code. It writes only research notes. The output is a cited answer or a recommendation, not a change.

1. **Find the primary sources.** Read code, tests, git history, ADRs, the issue tracker, and docs. Treat the repo's own notes as leads to check at HEAD. Send subagents for wide sweeps and keep only their conclusions and file pointers in the main context. When the primary source lives outside the repo, follow [Outside sources](#outside-sources).
2. **Answer.** For "how does X work": the key terms, the runtime flow, where things live, and the traps. For "why is it like this": the decision, its evidence, and the tradeoff. For "should we do X or Y": a table of the options and your recommendation.
3. **Cite.** Every claim names its file and line, commit, or document. Label anything inferred as inferred.
4. **Push back.** If the question rests on a wrong premise, say so.

If the answer leads to a change, stop and re-route through the router.

## Outside sources

For facts from official docs, a third-party API, or a dependency's source, spawn a background subagent with a fresh context and keep working while it reads. Give it the question, the decision that waits on the answer, and the file to write. Its job:

- **Read primary sources**: official docs, source code, specs, and first-party APIs, not a blog post or an answer that summarizes them. When a page cites another source, read that source. A claim is settled by the source that owns it: the spec for a protocol, the code for a library's behavior, the vendor's docs for an API.
- **Write one Markdown file** at `.plumb/<slug>/research/<name>.md`. Lead with a short answer. Cite each claim with a link and the version or date it applies to. Label anything inferred as inferred, and list what it could not confirm.
- Never push a branch or open a PR.

When it reports, read the file and check that each claim the decision rests on carries a citation. Report the file's path with the answer.

**Reply.** The answer with citations.
