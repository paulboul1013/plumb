#!/usr/bin/env node
// Runs a command in a throwaway worktree at a ref, or at a snapshot of the current tree, so checking the
// base or running a long verification never swaps, restores, or rebuilds files in the caller's checkout.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isMain } from './entry.mjs';

const USAGE = `usage: run-at.mjs <ref> [--with <path>]... [--link <path>]... [--timeout <sec>] [--keep] -- <command> [args...]
       run-at.mjs --tree [--with <path>]... [--link <path>]... [--timeout <sec>] [--keep] -- <command> [args...]`;
const GRACE_MS = 2000;
const isLink = (path) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

function usage(message) {
  console.error(`error: ${message}\n${USAGE}`);
  process.exit(2);
}

function git(args, cwd, env) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: env ? { ...process.env, ...env } : process.env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 << 20 }).trim();
}

function parse(argv) {
  const split = argv.indexOf('--');
  if (split < 0) usage('expected "--" before the command');
  const command = argv.slice(split + 1);
  if (!command.length) usage('missing command after "--"');
  const opts = { ref: null, tree: false, keep: false, with: [], link: [], timeout: 600, command };
  const flags = argv.slice(0, split);
  for (let i = 0; i < flags.length; i += 1) {
    const flag = flags[i];
    if (flag === '--tree') opts.tree = true;
    else if (flag === '--keep') opts.keep = true;
    else if (flag === '--with' || flag === '--link' || flag === '--timeout') {
      const value = flags[i += 1];
      if (value === undefined) usage(`${flag} needs a value`);
      if (flag === '--with') opts.with.push(value);
      else if (flag === '--link') opts.link.push(value);
      else {
        opts.timeout = Number(value);
        if (!(opts.timeout > 0)) usage(`bad --timeout "${value}": a positive number of seconds`);
      }
    } else if (flag.startsWith('-')) usage(`unknown flag ${flag}`);
    else if (opts.ref !== null) usage(`more than one ref: "${opts.ref}" and "${flag}"`);
    else opts.ref = flag;
  }
  if (opts.tree === (opts.ref !== null)) usage('give exactly one of <ref> or --tree');
  return opts;
}

function overlays(paths, root, cwd) {
  return paths.map((path) => {
    const abs = resolve(cwd, path);
    if (!existsSync(abs)) usage(`--with ${path}: no such file or directory`);
    const rel = relative(root, realpathSync(abs));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) usage(`--with ${path}: outside the repo at ${root}`);
    return { from: abs, rel };
  });
}

// The repo that owns `dir`, the same for all its worktrees. A submodule belongs to the repo that holds it.
function repoOf(dir) {
  const parent = git(['rev-parse', '--show-superproject-working-tree'], dir);
  return parent ? repoOf(parent) : git(['rev-parse', '--path-format=absolute', '--git-common-dir'], dir);
}

// Whether `path` holds code of the repo at `root`, in this or another of its worktrees: any file git does not ignore.
// Ask about the files, because a folder such as `.venv` may ignore its own contents without being ignored itself.
function isSource(path, root) {
  const cwd = statSync(path).isDirectory() ? path : dirname(path);
  try {
    if (repoOf(cwd) !== repoOf(root)) return false;
  } catch {
    return false;
  }
  return git(['ls-files', '--cached', '--others', '--exclude-standard', '--', path], cwd) !== '';
}

// The first link in `folder` or its direct subfolders that leads out to code of the repo. An npm workspace
// package is linked like this, and through it the run would test the caller's code instead of the ref's.
function linkBack(folder, root, depth = 1, dir = folder) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      if (!existsSync(path)) continue;
      const to = realpathSync(path);
      if (relative(folder, to).startsWith('..') && isSource(to, root)) return { path: relative(folder, path), to };
    } else if (entry.isDirectory() && depth > 0) {
      const found = linkBack(folder, root, depth - 1, path);
      if (found) return found;
    }
  }
  return null;
}

// Ignored folders the command needs, such as installed dependencies, shared by symlink instead of copied.
// The folder itself may be a symlink out of the repo, as it often is in a linked worktree.
function links(paths, root, cwd) {
  return paths.map((path) => {
    const abs = resolve(cwd, path);
    if (!existsSync(abs)) usage(`--link ${path}: no such file or directory`);
    const rel = relative(root, join(realpathSync(dirname(abs)), basename(abs)));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) usage(`--link ${path}: outside the repo at ${root}`);
    const target = realpathSync(abs);
    if (isSource(target, root)) usage(`--link ${path}: ${target} holds files that git does not ignore, so the run would use the caller's copy of that code instead of the ref's`);
    const back = statSync(target).isDirectory() ? linkBack(target, root) : null;
    if (back) usage(`--link ${path}: ${join(path, back.path)} leads to ${back.to}, so the run would use that code instead of the ref's; install the folder in the worktree instead`);
    return { from: abs, target, rel };
  });
}

// A commit of the working tree as `git add -A` sees it, built in a private index so the caller's index,
// refs, and stash never change. The index copy only keeps the stat cache warm.
function snapshot(root, scratch) {
  const env = { GIT_INDEX_FILE: join(scratch, 'index') };
  const index = resolve(root, git(['rev-parse', '--git-path', 'index'], root));
  if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
  else git(['read-tree', 'HEAD'], root, env);
  git(['add', '-A'], root, env);
  const tree = git(['write-tree'], root, env);
  return git(['-c', 'user.name=run-at', '-c', 'user.email=run-at@localhost', 'commit-tree', tree, '-p', 'HEAD', '-m', 'run-at snapshot'], root);
}

function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {}
}

async function stopGroup(pid) {
  if (!groupAlive(pid)) return;
  killGroup(pid, 'SIGTERM');
  for (let waited = 0; waited < GRACE_MS && groupAlive(pid); waited += 50) await new Promise((r) => setTimeout(r, 50));
  killGroup(pid, 'SIGKILL');
}

export async function runAt(argv, cwd = process.cwd()) {
  const opts = parse(argv);
  let root;
  try {
    root = realpathSync(git(['rev-parse', '--show-toplevel'], cwd));
  } catch {
    usage(`not inside a git work tree: ${cwd}`);
  }
  const copies = overlays(opts.with, root, cwd);
  const shared = links(opts.link, root, cwd);
  let sha;
  try {
    sha = git(['rev-parse', '--verify', '--quiet', `${opts.tree ? 'HEAD' : opts.ref}^{commit}`], root);
  } catch {
    usage(opts.tree ? '--tree needs a HEAD commit' : `bad ref "${opts.ref}"`);
  }

  const scratch = mkdtempSync(join(tmpdir(), 'run-at-'));
  const dir = join(scratch, 'tree');
  let child = null;
  let finishing = false;

  const cleanup = () => {
    if (opts.keep) {
      console.error(`run-at: kept worktree at ${dir}\nrun-at: remove it with: git worktree remove --force ${dir} && rm -rf ${scratch}`);
      rmSync(join(scratch, 'index'), { force: true });
      return;
    }
    try {
      git(['worktree', 'remove', '--force', dir], root);
    } catch {}
    rmSync(scratch, { recursive: true, force: true });
    try {
      git(['worktree', 'prune'], root);
    } catch {}
  };

  const finish = async (code) => {
    if (finishing) return;
    finishing = true;
    if (child?.pid) await stopGroup(child.pid);
    cleanup();
    process.exit(code);
  };

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => finish(128 + constants.signals[signal]));

  try {
    if (opts.tree) sha = snapshot(root, scratch);
    git(['worktree', 'add', '--detach', '--quiet', dir, sha], root);
    for (const { from, rel } of copies) {
      const to = join(dir, rel);
      mkdirSync(dirname(to), { recursive: true });
      if (statSync(from).isDirectory()) cpSync(from, to, { recursive: true, force: true });
      else copyFileSync(from, to);
    }
    for (const { from, target, rel } of shared) {
      const to = join(dir, rel);
      // A --tree snapshot already holds a symlink that git does not ignore. A relative one leads nowhere from here.
      if (isLink(to) && isLink(from) && readlinkSync(to) === readlinkSync(from)) rmSync(to);
      mkdirSync(dirname(to), { recursive: true });
      symlinkSync(target, to);
    }
  } catch (error) {
    console.error(`error: cannot set up the worktree: ${error.stderr?.toString().trim() || error.message}`);
    cleanup();
    process.exit(1);
  }

  console.error(`run-at: ${opts.tree ? 'tree' : opts.ref} ${sha} in ${dir}`);
  // detached puts the command in its own process group, so a timeout or signal reaches its grandchildren too.
  child = spawn(opts.command[0], opts.command.slice(1), { cwd: dir, stdio: 'inherit', detached: true });
  const timer = setTimeout(() => {
    console.error(`run-at: timed out after ${opts.timeout}s, killing the command`);
    finish(124);
  }, opts.timeout * 1000);
  child.on('error', (error) => {
    clearTimeout(timer);
    console.error(`error: cannot run ${opts.command[0]}: ${error.message}`);
    finish(127);
  });
  child.on('exit', (code, signal) => {
    clearTimeout(timer);
    finish(code ?? 128 + constants.signals[signal]);
  });
}

if (isMain(import.meta.url)) await runAt(process.argv.slice(2));
