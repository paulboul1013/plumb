// Edits that `git status` does not show: files flagged skip-worktree or assume-unchanged whose
// content on disk differs from the index. A flagged file that matches the index, or is missing
// from disk as in a sparse checkout, holds no edit.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function git(cwd, args, input, env) {
  return execFileSync('git', args, {
    cwd, input, env: env && { ...process.env, ...env }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
  });
}

export const entries = (text) => text.split('\0').filter(Boolean);

// `ls-files -v` tags assume-unchanged entries in lower case and skip-worktree entries with S.
const FLAG = { 'assume-unchanged': /^[a-z]/, 'skip-worktree': /^S/ };

// The flagged files under `pathspecs` (all when empty, relative to `dir`) whose edits git status
// hides, as `{ file, flag }` with `file` relative to the top of the work tree. Throws when git fails.
export function hiddenEdits(dir, pathspecs = []) {
  const flagOf = new Map();
  for (const entry of entries(git(dir, ['ls-files', '-v', '-z', '--full-name', '--', ...pathspecs]))) {
    const flag = Object.keys(FLAG).find((name) => FLAG[name].test(entry));
    if (flag) flagOf.set(entry.slice(2), flag);
  }
  if (!flagOf.size) return [];
  // Clear the flags on a copy of the index, so git itself compares the files (filters, modes,
  // symlinks) without touching the real index.
  const scratch = mkdtempSync(join(tmpdir(), 'hidden-edits-'));
  try {
    const index = join(scratch, 'index');
    copyFileSync(git(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim(), index);
    // ls-files --full-name gave paths from the top, which is where the steps below read them.
    const top = git(dir, ['rev-parse', '--show-toplevel']).trim();
    const env = { GIT_INDEX_FILE: index };
    const files = [...flagOf.keys()];
    const list = files.join('\0') + '\0';
    // update-index applies one flag option per run, so each flag gets its own.
    for (const flag of ['--no-skip-worktree', '--no-assume-unchanged']) git(top, ['update-index', flag, '-z', '--stdin'], list, env);
    git(top, ['update-index', '-q', '--refresh'], undefined, env);
    const changed = entries(git(top, ['diff-files', '-z', '--name-status', '--', ...files.map((f) => `:(literal)${f}`)], undefined, env));
    const edits = [];
    for (let k = 0; k < changed.length; k += 2) if (changed[k] !== 'D') edits.push({ file: changed[k + 1], flag: flagOf.get(changed[k + 1]) });
    return edits;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
