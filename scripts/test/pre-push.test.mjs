import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Set by the outer `node --test`, it would make the hook's own `node --test` skip every file.
const { NODE_TEST_CONTEXT, ...env } = process.env;

// A repo with the real hook and small stand-ins for the checks: the plugin check fails while `bad` exists.
function repo(t) {
  const base = mkdtempSync(join(tmpdir(), 'pre-push-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'repo');
  mkdirSync(join(dir, 'scripts', 'test'), { recursive: true });
  for (const p of ['.githooks', 'scripts/run-at.mjs', 'scripts/entry.mjs']) cpSync(join(root, p), join(dir, p), { recursive: true });
  writeFileSync(join(dir, 'scripts', 'check-plugin.mjs'), "import { existsSync } from 'node:fs';\nif (existsSync('bad')) { console.log('skills/x: broken'); process.exit(1); }\n");
  // The real tests make their own repos, so git must not be pointed at this one.
  writeFileSync(join(dir, 'scripts', 'test', 'own-repo.test.mjs'), `import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('a new repo is its own', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'pre-push-own-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '--allow-empty', '-m', 'written by a test');
});
`);
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (message) => { git('add', '-A'); git('commit', '-q', '-m', message); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@localhost');
  git('init', '-q', '--bare', join(base, 'remote.git'));
  git('remote', 'add', 'origin', join(base, 'remote.git'));
  git('config', 'core.hooksPath', '.githooks');
  const good = commit('good');
  const push = (args, cwd = dir) => spawnSync('git', ['push', 'origin', ...args], { cwd, encoding: 'utf8', env });
  const remote = (branch) => git('ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0];
  return { base, dir, git, commit, good, push, remote };
}

test('a push is refused when the checks fail on the commit, even if an uncommitted edit fixes them', (t) => {
  const { dir, commit, good, push, remote } = repo(t);
  const first = push(['main']);
  assert.equal(first.status, 0, first.stderr);
  writeFileSync(join(dir, 'bad'), '');
  commit('bad');
  rmSync(join(dir, 'bad'));
  const run = push(['main']);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /skills\/x: broken/);
  assert.equal(remote('main'), good);
});

test('an uncommitted edit does not stop a push of a good commit, and deleting a branch runs no check', (t) => {
  const { dir, git, commit, good, push, remote } = repo(t);
  writeFileSync(join(dir, 'bad'), '');
  const run = push(['main', 'main:old']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(remote('old'), good);
  commit('bad');
  const gone = push([':old']);
  assert.equal(gone.status, 0, gone.stderr);
  assert.doesNotMatch(gone.stderr, /pre-push: /);
  assert.equal(remote('old'), '');
  assert.equal(git('worktree', 'list').split('\n').length, 1);
});

test('a push from a linked worktree keeps the tests out of this repo', (t) => {
  const { base, git, good, push, remote } = repo(t);
  git('worktree', 'add', '-q', '-b', 'side', join(base, 'side'));
  const run = push(['side'], join(base, 'side'));
  assert.equal(run.status, 0, run.stderr);
  assert.equal(remote('side'), good);
  assert.equal(git('rev-parse', 'side'), good);
});

test('the plugin check fails in a checkout where the hook is not enabled', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pre-push-off-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const p of ['skills', 'agents', 'scripts', 'hooks', '.claude-plugin', '.githooks', 'docs', 'AGENTS.md', 'README.md']) cpSync(join(root, p), join(dir, p), { recursive: true });
  const check = () => spawnSync('node', [join(dir, 'scripts', 'check-plugin.mjs')], { encoding: 'utf8', env });
  // An installed copy is no checkout, so nothing is pushed from it.
  assert.equal(check().status, 0, check().stdout);
  execFileSync('git', ['init', '-q'], { cwd: dir, env });
  assert.equal(check().status, 1);
  assert.match(check().stdout, /git config core\.hooksPath \.githooks/);
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: dir, env });
  assert.equal(check().status, 0, check().stdout);
});
