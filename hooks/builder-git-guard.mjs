#!/usr/bin/env node
// PreToolUse guard against git commands that discard uncommitted work.
// A plumb-builder may not rewrite or discard working-tree state at all, because a worktree can fall back
// to the parent's checkout and sweep up its uncommitted work. Every other agent is stopped only when git,
// asked in the command's own repo, says the command would lose uncommitted content, or when it stashes the
// checkout only to run something without the edits.
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { commands, gitInvocation, program } from './shell-commands.mjs';
import { isMain } from '../scripts/entry.mjs';
import { hiddenEdits } from '../scripts/hidden-edits.mjs';

// Each rule gets git's subcommand and its arguments, after git's global options.
const DESTRUCTIVE = {
  stash: () => true,
  restore: () => true,
  clean: () => true,
  reset: (args) => args.includes('--hard'),
  checkout: (args, dir) => args.includes('--') || args.includes('.') || args.includes('--force') || hasShort(args, 'f') ||
    checkoutNamesPaths(args, dir),
  switch: (args) => args.some((a) => a === '-f' || a === '--force' || a === '--discard-changes'),
};

const RUN_AT = 'node "${PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}/scripts/run-at.mjs"';
const OVERLAYS = '[--with <file>] [--link <ignored folder>]';

// Run git in `dir` and return its stdout, or null when git fails, so a broken probe never blocks.
function git(dir, args) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
  } catch {
    return null;
  }
}

// Paths under `pathspecs` with uncommitted changes, or null when git fails. `git status -z` hides
// edits to assume-unchanged files, which checkout, restore, reset and switch overwrite, so those
// are read separately. Skip-worktree edits survive these commands.
function dirtyPaths(dir, pathspecs, untracked = 'no') {
  const out = git(dir, ['status', '--porcelain=v1', '-z', `--untracked-files=${untracked}`, '--', ...pathspecs]);
  if (out === null) return null;
  const paths = [];
  const entries = out.split('\0');
  for (let k = 0; k < entries.length; k++) {
    if (!entries[k]) continue;
    paths.push(entries[k].slice(3));
    if (/^[RC]/.test(entries[k])) k++;
  }
  let hidden;
  try {
    hidden = hiddenEdits(dir, pathspecs);
  } catch {
    return null;
  }
  for (const { file, flag } of hidden) if (flag === 'assume-unchanged' && !paths.includes(file)) paths.push(file);
  return paths;
}

// Split a subcommand's arguments into options and operands, given the options that take a separate value.
// `--` ends the options; `dashdash` is true when it was written.
function operands(args, valueOptions) {
  const options = [];
  const positional = [];
  let dashdash = -1;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === '--') { dashdash = positional.length; positional.push(...args.slice(k + 1)); break; }
    if (a.startsWith('-') && a !== '-') {
      options.push(a);
      if (valueOptions.includes(a)) options.push(args[++k]);
    } else positional.push(a);
  }
  return { options, positional, dashdash };
}

const CHECKOUT_CREATE = ['-b', '-B', '--orphan'];
const CHECKOUT_VALUE_OPTIONS = [...CHECKOUT_CREATE, '--conflict'];
// Short options whose value may be glued on, as in -bfeature: the letters after them are the value.
const SHORT_WITH_VALUE = new Set(['b', 'B', 'c', 'C', 'e', 's']);
const hasShort = (options, letter) => options.some((o) => {
  if (!/^-[a-zA-Z]/.test(o)) return false;
  for (const c of o.slice(1)) {
    if (c === letter) return true;
    if (SHORT_WITH_VALUE.has(c)) return false;
  }
  return false;
});
const listed = (paths) => paths.slice(0, 10).join(', ') + (paths.length > 10 ? `, and ${paths.length - 10} more` : '');

// A command that overwrites every tracked file loses whatever tracked change the tree holds.
function wholeTree(dir) {
  const paths = dirtyPaths(dir, []);
  return paths?.length ? [`the working tree (${listed(paths)})`] : paths;
}

// The directory a git call runs in, from its `-C` options. Its other global options are not passed on,
// because `-c` can name a command for git to run. Null when `--git-dir` or `--work-tree` points git elsewhere.
function gitCwd(dir, globals) {
  if (globals.some((g) => /^--(git-dir|work-tree)(=|$)/.test(g))) return null;
  for (let k = 0; k < globals.length; k++) if (globals[k] === '-C') dir = resolve(dir, globals[++k] ?? '');
  return dir;
}

// The directory after a simple `cd <dir>`, or null when the target cannot be known without the shell.
function cd(dir, argv) {
  const target = argv[1];
  if (argv.length !== 2 || dir === null || /^[-~]/.test(target) || target.includes('$')) return null;
  return resolve(dir, target);
}

// Whether a `git checkout` without `--` names files rather than only a branch or commit.
// When an operand could be both, or git cannot tell in `dir`, count it as a file.
function checkoutNamesPaths(args, dir) {
  const { options, positional } = operands(args, CHECKOUT_VALUE_OPTIONS);
  if (options.some((o) => CHECKOUT_CREATE.includes(o)) || positional.length > 1) return positional.length > 1;
  const [op] = positional;
  if (op === undefined || op === '-') return false;
  if (dir === null) return true;
  const isRef = git(dir, ['rev-parse', '--verify', '-q', `${op}^{commit}`]) !== null;
  const isPath = existsSync(resolve(dir, op)) || git(dir, ['ls-files', '--error-unmatch', '--', op]) !== null;
  return isPath || !isRef;
}

// For a non-builder, return what the command would lose: a list of paths, or [] for nothing. Null when unsure.
const LOSES = {
  checkout(args, dir) {
    const { options, positional, dashdash } = operands(args, CHECKOUT_VALUE_OPTIONS);
    if (options.includes('--force') || hasShort(options, 'f')) return wholeTree(dir);
    if (options.some((o) => CHECKOUT_CREATE.includes(o))) return [];
    // With `<tree-ish> --`, git also overwrites untracked files that the tree-ish holds.
    const pathspecs = dashdash < 0 ? positional : positional.slice(dashdash);
    if (!pathspecs.length) return [];
    return dirtyPaths(dir, pathspecs, dashdash > 0 ? 'all' : 'no');
  },
  restore(args, dir) {
    const { options, positional } = operands(args, ['-s', '--source']);
    const worktree = options.includes('--worktree') || hasShort(options, 'W');
    const staged = options.includes('--staged') || hasShort(options, 'S');
    if (staged && !worktree) return [];
    if (!positional.length) return [];
    const source = options.includes('--source') || options.some((o) => o.startsWith('--source=')) || hasShort(options, 's');
    return dirtyPaths(dir, positional, source ? 'all' : 'no');
  },
  reset: (args, dir) => (args.includes('--hard') ? wholeTree(dir) : []),
  switch(args, dir) {
    const { options } = operands(args, ['-c', '-C', '--orphan', '--conflict']);
    const forced = options.some((o) => o === '--force' || o === '--discard-changes') || hasShort(options, 'f');
    return forced ? wholeTree(dir) : [];
  },
  // Ask `git clean -n` with the same flags and pathspecs what the forced run would remove.
  clean(args, dir) {
    let forced = false;
    const dryRun = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '--') { dryRun.push(...args.slice(k)); break; }
      if (a === '--dry-run') return [];
      if (a === '--force') { forced = true; continue; }
      if (a === '--interactive') continue;
      if (/^-[a-zA-Z]+$/.test(a)) {
        if (a.includes('n')) return [];
        forced ||= a.includes('f');
        const rest = a.replace(/[fi]/g, '');
        if (rest !== '-') dryRun.push(rest);
        if (a.endsWith('e')) dryRun.push(args[++k]);
        continue;
      }
      dryRun.push(a);
      if (a === '--exclude') dryRun.push(args[++k]);
    }
    if (!forced) return [];
    const out = git(dir, ['clean', '-n', ...dryRun]);
    if (out === null) return null;
    return out.split('\n').filter((l) => l.startsWith('Would remove ')).map((l) => l.slice('Would remove '.length));
  },
};

function reasonFor(sub, lost) {
  return `\`git ${sub}\` would discard uncommitted changes in ${listed(lost)}. ` +
    `To run something against another ref, use \`${RUN_AT} <ref> ${OVERLAYS} -- <cmd>\` instead of swapping files; ` +
    'it runs in a throwaway worktree and leaves this checkout alone. ' +
    'If the user asked to discard these changes, ask them to run the command themselves.';
}

// Commands that only report or steer the shell, so a stash around them and git is for moving the branch
// under the edits, which run-at cannot do.
const PASSIVE = new Set(['git', 'gh', 'cd', 'echo', 'printf', 'true', 'false', ':', 'test', '[', '[[', 'set', 'export', 'unset', 'trap', 'exit', 'sleep', 'date', 'pwd',
  'ls', 'cat', 'head', 'tail', 'grep', 'rg', 'sed', 'awk', 'cut', 'tr', 'sort', 'uniq', 'wc', 'tee', 'seq', 'for']);

// Whether one command line stashes the checkout, runs something on what is left, and pops the edits back.
// If the middle hangs or is killed, the edits stay in the stash, which every worktree of the repo shares.
function stashRoundTrip(argvs) {
  const action = (argv) => {
    const [sub, first = 'push'] = gitInvocation(argv)?.args ?? [];
    return sub !== 'stash' ? null : first.startsWith('-') || first === 'save' ? 'push' : first;
  };
  const push = argvs.findIndex((argv) => action(argv) === 'push');
  const pop = argvs.findLastIndex((argv) => ['pop', 'apply'].includes(action(argv)));
  return push >= 0 && argvs.slice(push + 1, Math.max(pop, 0)).some((argv) => {
    const [name] = program(argv);
    const [sub, first] = gitInvocation(argv)?.args ?? [];
    if (sub === 'bisect' && first === 'run') return true;
    return name !== undefined && !PASSIVE.has(name);
  });
}

export function blockReason(input) {
  if (input.tool_name !== 'Bash') return null;
  const isBuilder = /plumb-builder$/.test(input.agent_type ?? '');
  let dir = input.cwd || process.cwd();
  const argvs = commands(String(input.tool_input?.command ?? ''));
  if (!isBuilder && stashRoundTrip(argvs)) {
    return 'This stashes the checkout, runs something, and pops the stash. If the run hangs or is killed, the uncommitted work stays in the stash. ' +
      `To run something against another ref, use \`${RUN_AT} <ref> ${OVERLAYS} -- <cmd>\` instead; ` +
      'it runs in a throwaway worktree and leaves this checkout alone.';
  }
  for (const argv of argvs) {
    if (argv[0] === 'cd') { dir = cd(dir, argv); continue; }
    const call = gitInvocation(argv);
    if (!call) continue;
    const [sub, ...args] = call.args;
    const cwd = dir === null ? null : gitCwd(dir, call.globals);
    if (isBuilder) {
      if (!DESTRUCTIVE[sub]?.(args, cwd)) continue;
      return `plumb-builder may not run \`git ${sub}\`: it can discard or hide uncommitted work in a shared checkout. ` +
        `To run something against the base, use \`${RUN_AT} <base> ${OVERLAYS} -- <command>\`, ` +
        'which runs it in a throwaway worktree and leaves this checkout alone.';
    }
    const lost = cwd === null ? null : LOSES[sub]?.(args, cwd);
    if (lost?.length) return reasonFor(sub, lost);
  }
  return null;
}

if (isMain(import.meta.url)) {
  if (process.env.PLUMB_HOOK === 'off') process.exit(0);
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const reason = blockReason(input);
  if (reason) {
    process.stderr.write(reason + '\n');
    process.exit(2);
  }
}
