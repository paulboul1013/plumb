import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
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

test('--link shares an ignored folder, even one that is a symlink out of the repo, and cleanup leaves it alone', () => {
  const { dir, g, old } = repo();
  const shared = mkdtempSync(join(tmpdir(), 'run-at-shared-'));
  leftovers.push(shared);
  writeFileSync(join(shared, 'lib.txt'), 'shared lib\n');
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'deps\nvendor\n');
  symlinkSync(shared, join(dir, 'deps'));
  mkdirSync(join(dir, 'vendor', 'pkg'), { recursive: true });
  writeFileSync(join(dir, 'vendor', 'pkg', 'p.txt'), 'nested\n');
  for (const [link, file, text] of [['deps', 'deps/lib.txt', 'shared lib\n'], ['vendor/pkg', 'vendor/pkg/p.txt', 'nested\n']]) {
    const run = runAt(dir, [old, '--link', link, '--', ...cat(file)]);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, text);
    assert.equal(existsSync(tempDirOf(run)), false);
  }
  assert.equal(readFileSync(join(shared, 'lib.txt'), 'utf8'), 'shared lib\n');
  assert.equal(readFileSync(join(dir, 'vendor', 'pkg', 'p.txt'), 'utf8'), 'nested\n');
  assert.equal(worktrees(g).length, 1);
  // A path git does not ignore is the caller's own code, which the ref has its own copy of.
  const source = runAt(dir, [old, '--link', 'a.txt', '--', 'true']);
  assert.equal(source.status, 2);
  assert.match(source.stderr, /--link a\.txt: .*does not ignore/);
  assert.equal(worktrees(g).length, 1);
});

test('--link with --tree accepts a symlinked folder the snapshot already holds', () => {
  const { dir } = repo();
  const shared = mkdtempSync(join(tmpdir(), 'run-at-shared-'));
  leftovers.push(shared);
  writeFileSync(join(shared, 'lib.txt'), 'shared lib\n');
  // A pattern with a trailing slash matches folders only, so git takes the symlink as an untracked file.
  writeFileSync(join(dir, '.gitignore'), 'deps/\n');
  symlinkSync(shared, join(dir, 'deps'));
  const run = runAt(dir, ['--tree', '--link', 'deps', '--', ...cat('deps/lib.txt')]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'shared lib\n');
  // A relative link does not resolve from the throwaway worktree, so it is pointed at the same folder.
  rmSync(join(dir, 'deps'));
  symlinkSync(join('..', basename(shared)), join(dir, 'deps'));
  const relative = runAt(dir, ['--tree', '--link', 'deps', '--', ...cat('deps/lib.txt')]);
  assert.equal(relative.status, 0, relative.stderr);
  assert.equal(relative.stdout, 'shared lib\n');
});

test('--link takes a folder whose contents are ignored, though the folder itself is not', () => {
  const { dir, old } = repo();
  // Python's venv and uv write this file into the environment they create.
  mkdirSync(join(dir, '.venv'));
  writeFileSync(join(dir, '.venv', '.gitignore'), '*\n');
  writeFileSync(join(dir, '.venv', 'pyvenv.cfg'), 'home = /usr/bin\n');
  const run = runAt(dir, [old, '--link', '.venv', '--', ...cat('.venv/pyvenv.cfg')]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'home = /usr/bin\n');
});

test('--link refuses a link into a submodule of the repo', () => {
  const { dir, g, old } = repo();
  const sub = repo();
  g('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', sub.dir, 'libs/sub');
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
  mkdirSync(join(dir, 'node_modules'));
  symlinkSync('../libs/sub', join(dir, 'node_modules', 'sub'));
  const run = runAt(dir, [old, '--link', 'node_modules', '--', 'true']);
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /libs\/sub/);
});

test('--link refuses a folder that leads back to the caller\'s sources', () => {
  const { dir, g, old } = repo();
  mkdirSync(join(dir, 'packages', 'lib'), { recursive: true });
  writeFileSync(join(dir, 'packages', 'lib', 'index.js'), 'new\n');
  mkdirSync(join(dir, 'node_modules', '@me'), { recursive: true });
  mkdirSync(join(dir, 'node_modules', 'plain'));
  symlinkSync('plain', join(dir, 'node_modules', 'alias'));
  symlinkSync('nowhere', join(dir, 'node_modules', 'dangling'));
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'node_modules\n');
  assert.equal(runAt(dir, [old, '--link', 'node_modules', '--', 'true']).status, 0);
  // A pnpm package folder links to the root store, which git ignores: dependencies, not sources.
  mkdirSync(join(dir, 'packages', 'app', 'node_modules'), { recursive: true });
  symlinkSync('../../../node_modules/plain', join(dir, 'packages', 'app', 'node_modules', 'plain'));
  assert.equal(runAt(dir, [old, '--link', 'packages/app/node_modules', '--', 'true']).status, 0);
  symlinkSync('../../packages/lib', join(dir, 'node_modules', '@me', 'lib'));
  const run = runAt(dir, [old, '--link', 'node_modules', '--', 'true']);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /node_modules\/@me\/lib/);
  assert.match(run.stderr, /packages\/lib/);
  // The same through a linked worktree that borrows the main checkout's folder, and for one package's link.
  const linked = mkdtempSync(join(tmpdir(), 'run-at-linked-'));
  leftovers.push(linked);
  g('worktree', 'add', '-q', '--detach', join(linked, 'wt'));
  mkdirSync(join(linked, 'wt', 'packages', 'app'), { recursive: true });
  symlinkSync('../../lib', join(dir, 'packages', 'app', 'node_modules', 'lib'));
  symlinkSync(join(dir, 'packages', 'app', 'node_modules'), join(linked, 'wt', 'packages', 'app', 'node_modules'));
  assert.equal(runAt(join(linked, 'wt'), [old, '--link', 'packages/app/node_modules', '--', 'true']).status, 2);
  assert.equal(runAt(dir, [old, '--link', 'node_modules/@me/lib', '--', 'true']).status, 2);
  g('worktree', 'remove', '--force', join(linked, 'wt'));
  assert.equal(worktrees(g).length, 1);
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
    ['HEAD', '--link', 'missing', '--', 'true'],
    ['HEAD', '--link', '..', '--', 'true'],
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
