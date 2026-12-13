#!/usr/bin/env node
// Everything a review must see since <ref>: commits, staged and unstaged edits, and new files.
// `git diff <ref>...HEAD` sees commits only, so uncommitted work used to reach reviewers as an empty diff.
// --all shows every file as new, and works outside a git repo, so no agent runs `git init` just to get a fixed point.
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { isMain } from './entry.mjs';

const MAX_BUFFER = 64 * 1024 * 1024;

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER });
}

function insideRepo(cwd) {
  return spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, encoding: 'utf8' }).stdout.trim() === 'true';
}

function topLevel(cwd) {
  return realpathSync(git(['rev-parse', '--show-toplevel'], cwd).trim());
}

// -z keeps a non-ASCII or unusual name as is; without it git quotes the name and the path no longer exists.
function paths(text) {
  return text.split('\0').filter(Boolean);
}

// What git would list in `dir`, tracked or new, honoring .gitignore. Outside a repo a throwaway git dir
// in the temp dir stands in, so nothing is written to the project.
function listing(dir) {
  if (insideRepo(dir)) return paths(git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], dir));
  const gitDir = mkdtempSync(join(tmpdir(), 'review-diff-'));
  try {
    git(['init', '-q', '--bare', gitDir], dir);
    const listed = paths(git([`--git-dir=${gitDir}`, `--work-tree=${dir}`, 'ls-files', '-z', '--others', '--exclude-standard'], dir));
    // When the project contains the temp dir, the throwaway git dir would list itself.
    const own = relative(dir, gitDir) + '/';
    return listed.filter((file) => !file.startsWith(own));
  } finally {
    rmSync(gitDir, { recursive: true, force: true });
  }
}

// Every file under `dir`, relative to it. A nested repo or submodule is listed as one directory entry, so
// its own files are listed in its place, and a tracked file already deleted from disk is skipped. A symlink
// stays one entry, as git stores it, so a link to `.` or outside the project is never followed.
function filesUnder(dir) {
  const out = [];
  for (const entry of new Set(listing(dir))) {
    const path = join(dir, entry);
    let stat;
    try { stat = lstatSync(path); } catch { continue; }
    if (!stat.isDirectory()) out.push(entry);
    else if (insideRepo(path) && topLevel(path) === realpathSync(path)) out.push(...filesUnder(path).map((file) => join(entry, file)));
  }
  return out;
}

function asAdded(files, cwd) {
  let out = '';
  for (const file of files) {
    // --no-index exits 1 when the files differ, which is the expected case here.
    out += spawnSync('git', ['-c', 'core.quotePath=false', 'diff', '--no-index', '--', '/dev/null', file], { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER }).stdout;
  }
  return out;
}

// Every file shown as added, from the repo's top level or, outside a repo, from `cwd`.
export function reviewAll({ cwd = process.cwd(), filesOnly = false } = {}) {
  const root = insideRepo(cwd) ? topLevel(cwd) : realpathSync(cwd);
  const files = filesUnder(root);
  const out = files.length && (filesOnly ? files.join('\n') + '\n' : asAdded(files, root));
  if (!out || !out.trim()) throw new Error(`nothing to review in ${root}`);
  return out;
}

export function reviewDiff(ref, { cwd = process.cwd(), filesOnly = false } = {}) {
  if (!insideRepo(cwd)) throw new Error(`${cwd} is not in a git repo; run review-diff.mjs --all to review every file as new`);
  const ok = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd });
  if (ok.status !== 0) throw new Error(`"${ref}" is not a commit in ${cwd}`);
  const base = git(['merge-base', ref, 'HEAD'], cwd).trim();
  const untracked = git(['ls-files', '--others', '--exclude-standard'], cwd).split('\n').filter(Boolean);

  if (filesOnly) {
    const tracked = git(['diff', '--name-only', base], cwd).split('\n').filter(Boolean);
    const files = [...new Set([...tracked, ...untracked])];
    if (!files.length) throw new Error(`nothing to review since ${ref}`);
    return files.join('\n') + '\n';
  }

  const out = git(['diff', base], cwd) + asAdded(untracked, cwd);
  if (!out.trim()) throw new Error(`nothing to review since ${ref}`);
  return out;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const ref = args.find((a) => !a.startsWith('--'));
  const all = args.includes('--all');
  if (Boolean(ref) === all) {
    console.error('usage: review-diff.mjs <ref> [--files]\n       review-diff.mjs --all [--files]');
    process.exit(2);
  }
  try {
    const filesOnly = args.includes('--files');
    process.stdout.write(all ? reviewAll({ filesOnly }) : reviewDiff(ref, { filesOnly }));
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(1);
  }
}
