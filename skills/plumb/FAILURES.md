# Log your own failures

When you fix a mistake you made, log it right then:

```bash
node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/failure-log.mjs" add --context "..." --cause "..." --fix "..." --lane <lane> --skill <skill> --tag <kind>
```

Log your own errors caught by users, checks, proof or review, including discarded approaches. Exclude pre-existing failures, flakes and changed requests. Describe context, cause and fix in the user's language for `/plumb:retro`.
