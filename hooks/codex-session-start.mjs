import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/entry.mjs';

if (isMain(import.meta.url)) {
  if (process.env.PLUMB_HOOK === 'off') process.exit(0);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const additionalContext = `Plumb is installed at ${JSON.stringify(root)}. Use this absolute path in Plumb shell commands when PLUGIN_ROOT is unset. Read skills/plumb/CODEX.md under this root for Codex-specific workflow instructions.`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }) + '\n');
}
