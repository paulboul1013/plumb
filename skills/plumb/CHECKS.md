# Local test reuse

Opt in only for deterministic, read-only tests in a trusted checkout, independent of ignored files, stdin, external services, time and mutable dependencies. Use the same task slug. For example:

```bash
bash "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/record.sh" <slug> suite --local node --test
```

Only `node --test` and `python3 -m unittest` support reuse. A hit prints `reused:` and the original log. A different commit, working tree, command, runner, environment, missing log or expired entry causes a fresh run. Only successful, stable runs qualify for 15 minutes.

Use plain `--` for all other commands, uncertain inputs, release checks, live acceptance, proof against a base and any explicit rerun. Never infer a passing result from a failed lookup. For dirty trees the local key applies only to that command. It cannot stand in for a reviewer diff digest.
