#!/usr/bin/env node
// Everything a review must see since <ref>: commits, staged and unstaged edits, and new files.
// `git diff <ref>...HEAD` sees commits only, so uncommitted work used to reach reviewers as an empty diff.
// --all shows every file as new, and works outside a git repo, so no agent runs `git init` just to get a fixed point.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isMain } from './entry.mjs';

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function insideRepo(cwd) {
  return spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, encoding: 'utf8' }).stdout.trim() === 'true';
}

function lines(text) {
  return text.split('\n').filter(Boolean);
}

function everyFile(cwd) {
  if (insideRepo(cwd)) {
    const listed = lines(git(['ls-files', '--cached', '--others', '--exclude-standard'], cwd));
    return [...new Set(listed)].filter((file) => existsSync(join(cwd, file)));
  }
  // A throwaway git dir outside the project lets git apply the project's .gitignore files.
  const gitDir = mkdtempSync(join(tmpdir(), 'review-diff-'));
  try {
    git(['init', '-q', '--bare', gitDir], cwd);
    const listed = lines(git([`--git-dir=${gitDir}`, `--work-tree=${cwd}`, 'ls-files', '--others', '--exclude-standard'], cwd));
    // When the project is the temp dir itself, the throwaway git dir would list itself.
    const own = relative(resolve(cwd), gitDir) + '/';
    return listed.filter((file) => !file.startsWith(own));
  } finally {
    rmSync(gitDir, { recursive: true, force: true });
  }
}

function asAdded(files, cwd) {
  let out = '';
  for (const file of files) {
    // --no-index exits 1 when the files differ, which is the expected case here.
    out += spawnSync('git', ['diff', '--no-index', '--', '/dev/null', file], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;
  }
  return out;
}

function reviewAll(cwd, filesOnly) {
  const files = everyFile(cwd);
  if (!files.length) throw new Error(`nothing to review in ${cwd}`);
  if (filesOnly) return files.join('\n') + '\n';
  const out = asAdded(files, cwd);
  if (!out.trim()) throw new Error(`nothing to review in ${cwd}`);
  return out;
}

export function reviewDiff(ref, { cwd = process.cwd(), filesOnly = false, all = false } = {}) {
  if (all) return reviewAll(cwd, filesOnly);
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
    process.stdout.write(reviewDiff(all ? null : ref, { filesOnly: args.includes('--files'), all }));
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(1);
  }
}
