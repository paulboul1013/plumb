import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';

const script = fileURLToPath(new URL('../run-at.mjs', import.meta.url));

const leftovers = [];
after(() => { for (const dir of leftovers) rmSync(dir, { recursive: true, force: true }); });

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'run-at-test-'));
  leftovers.push(dir);
  const g = (...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'old\n');
  g('add', '.');
  g('commit', '-q', '-m', 'old');
  const old = g('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'a.txt'), 'new\n');
  g('commit', '-q', '-am', 'new');
  return { dir, g, old };
}

function runAt(dir, args) {
  return spawnSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', timeout: 30000 });
}

function tempDirOf(run) {
  const match = run.stderr.match(/^run-at: \S+ [0-9a-f]{40} in (.+)$/m);
  assert.ok(match, `stderr should name the temp dir, got: ${run.stderr}`);
  return match[1];
}

function worktrees(g) {
  return g('worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree '));
}

const cat = (file) => ['node', '-e', `process.stdout.write(require("fs").readFileSync(${JSON.stringify(file)}, "utf8"))`];

test('at an older ref the command sees that commit, and the worktree is removed afterwards', () => {
  const { dir, g, old } = repo();
  const run = runAt(dir, [old, '--', ...cat('a.txt')]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'old\n');
  assert.match(run.stderr.split('\n')[0], new RegExp(`^run-at: ${old} ${old} in `));
  assert.equal(existsSync(tempDirOf(run)), false);
  assert.equal(worktrees(g).length, 1);
});

test('the command exit code passes through, and a failing run still cleans up', () => {
  const { dir, g } = repo();
  const run = runAt(dir, ['HEAD', '--', 'node', '-e', 'process.exit(3)']);
  assert.equal(run.status, 3);
  assert.equal(existsSync(tempDirOf(run)), false);
  assert.equal(worktrees(g).length, 1);
});

test('--with overlays a new test file from the caller onto the ref', () => {
  const { dir, old } = repo();
  mkdirSync(join(dir, 't'));
  writeFileSync(join(dir, 't', 'new.test'), 'fresh test\n');
  const run = runAt(join(dir, 't'), [old, '--with', 'new.test', '--', ...cat('t/new.test')]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'fresh test\n');
});

test('an uncommitted edit, an untracked file, the index, and HEAD in the caller stay untouched', () => {
  const { dir, g, old } = repo();
  writeFileSync(join(dir, 'a.txt'), 'uncommitted edit\n');
  writeFileSync(join(dir, 'b.txt'), 'untracked\n');
  const before = { status: g('status', '--porcelain'), head: g('rev-parse', 'HEAD'), cached: g('diff', '--cached') };
  const run = runAt(dir, [old, '--with', 'b.txt', '--', ...cat('a.txt')]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'old\n');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'uncommitted edit\n');
  assert.equal(readFileSync(join(dir, 'b.txt'), 'utf8'), 'untracked\n');
  assert.deepEqual({ status: g('status', '--porcelain'), head: g('rev-parse', 'HEAD'), cached: g('diff', '--cached') }, before);
});

test('--keep leaves the worktree in place and prints its path', () => {
  const { dir, g } = repo();
  const run = runAt(dir, ['--keep', 'HEAD', '--', 'node', '-e', '']);
  assert.equal(run.status, 0, run.stderr);
  const kept = tempDirOf(run);
  assert.ok(existsSync(join(kept, 'a.txt')));
  assert.match(run.stderr, new RegExp(`kept.*${kept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.equal(worktrees(g).length, 2);
  writeFileSync(join(kept, 'build.out'), 'untracked output\n');
  const removal = run.stderr.match(/^run-at: remove it with: (.+)$/m);
  assert.ok(removal, run.stderr);
  leftovers.push(dirname(kept));
  execFileSync('sh', ['-c', removal[1]], { cwd: dir });
  assert.equal(existsSync(dirname(kept)), false);
  assert.equal(worktrees(g).length, 1);
});

test('--tree sees staged, unstaged, and untracked changes without touching the index', () => {
  const { dir, g } = repo();
  writeFileSync(join(dir, 'staged.txt'), 'staged\n');
  g('add', 'staged.txt');
  writeFileSync(join(dir, 'a.txt'), 'unstaged\n');
  writeFileSync(join(dir, 'untracked.txt'), 'untracked\n');
  writeFileSync(join(dir, '.gitignore'), 'ignored.txt\n');
  writeFileSync(join(dir, 'ignored.txt'), 'ignored\n');
  const before = { status: g('status', '--porcelain'), head: g('rev-parse', 'HEAD'), cached: g('diff', '--cached'), refs: g('for-each-ref') };
  const show = 'const f=require("fs");for(const n of ["staged.txt","a.txt","untracked.txt"])process.stdout.write(f.readFileSync(n,"utf8"));process.stdout.write(String(f.existsSync("ignored.txt")))';
  const run = runAt(dir, ['--tree', '--', 'node', '-e', show]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'staged\nunstaged\nuntracked\nfalse');
  assert.match(run.stderr.split('\n')[0], /^run-at: tree [0-9a-f]{40} in /);
  assert.deepEqual({ status: g('status', '--porcelain'), head: g('rev-parse', 'HEAD'), cached: g('diff', '--cached'), refs: g('for-each-ref') }, before);
  assert.equal(worktrees(g).length, 1);
});

test('--timeout kills the whole process group, exits 124, and cleans up', () => {
  const { dir, g } = repo();
  const pidFile = join(dir, 'grandchild.pid');
  const grandchild = `const c=require("child_process").spawn("node",["-e","setTimeout(()=>{},60000)"],{stdio:"ignore"});require("fs").writeFileSync(${JSON.stringify(pidFile)},String(c.pid));setTimeout(()=>{},60000)`;
  const run = runAt(dir, ['--timeout', '1', 'HEAD', '--', 'node', '-e', grandchild]);
  assert.equal(run.status, 124, run.stderr);
  assert.match(run.stderr, /timed out/);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  assert.throws(() => process.kill(pid, 0));
  assert.equal(existsSync(tempDirOf(run)), false);
  assert.equal(worktrees(g).length, 1);
});

test('bad input exits 2 with usage', () => {
  const { dir } = repo();
  for (const args of [
    ['no-such-ref', '--', 'true'],
    ['HEAD', '--with', 'missing.txt', '--', 'true'],
    ['HEAD', '--with', '..', '--', 'true'],
    ['HEAD', '--tree', '--', 'true'],
    ['HEAD'],
    ['HEAD', '--'],
    ['--', 'true'],
    ['HEAD', '--timeout', 'soon', '--', 'true'],
    ['HEAD', '--bogus', '--', 'true'],
  ]) {
    const run = runAt(dir, args);
    assert.equal(run.status, 2, `${args.join(' ')}: ${run.stderr}`);
    assert.match(run.stderr, /usage: run-at\.mjs/, args.join(' '));
  }
});

test('a SIGTERM to run-at itself stops the command and removes the worktree', async () => {
  const { dir, g } = repo();
  const child = spawn('node', [script, 'HEAD', '--', 'node', '-e', 'setTimeout(()=>{},60000)'], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  const exited = new Promise((done) => child.on('exit', (status) => done(status)));
  const started = new Promise((ready) => child.stderr.on('data', (chunk) => { stderr += chunk; if (/^run-at: .* in /m.test(stderr)) ready(); }));
  await Promise.race([started, exited]);
  child.kill('SIGTERM');
  assert.equal(await exited, 143, stderr);
  assert.equal(existsSync(tempDirOf({ stderr })), false);
  assert.equal(worktrees(g).length, 1);
});
