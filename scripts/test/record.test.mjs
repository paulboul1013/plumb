import { createHash } from 'node:crypto';
import { lookup, checkKey } from '../local-check.mjs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const script = fileURLToPath(new URL('../record.mjs', import.meta.url));

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'record-'));
  const g = (...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'base\n');
  g('add', '.');
  g('commit', '-q', '-m', 'base');
  return { dir, g };
}

function record(dir, args, input) {
  return spawnSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', input });
}

function savedLog(run) {
  const last = run.stderr.trim().split('\n').at(-1);
  const match = last.match(/^recorded: (.+)$/);
  assert.ok(match, `last stderr line should name the log, got: ${last}`);
  return readFileSync(match[1], 'utf8');
}

function header(log, key) {
  return log.match(new RegExp(`^# ${key}: (.*)$`, 'm'))?.[1];
}

test('a passing command writes its output under a header with sha, clean diff, and exit 0', () => {
  const { dir, g } = repo();
  const run = record(dir, ['cart', 'unit', '--', 'node', '-e', 'console.log("all good"); console.error("warned")']);
  assert.equal(run.status, 0);
  assert.match(run.stdout, /all good/);
  const log = savedLog(run);
  assert.equal(header(log, 'sha'), g('rev-parse', 'HEAD'));
  assert.equal(header(log, 'diff'), 'clean');
  assert.equal(header(log, 'exit'), '0');
  assert.equal(header(log, 'cwd'), '.');
  assert.match(header(log, 'cmd'), /^node -e '.*all good.*'$/);
  assert.match(header(log, 'time'), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/);
  assert.match(log, /\n\n[\s\S]*all good[\s\S]*warned/);
  const files = readdirSync(join(dir, '.plumb/cart/evidence'));
  assert.equal(files.length, 1);
  assert.match(files[0], /^\d{8}T\d{6}Z-unit\.log$/);
});

test('a failing command keeps its exit code and records it', () => {
  const { dir } = repo();
  const run = record(dir, ['cart', 'fail', '--', 'node', '-e', 'console.log("boom"); process.exit(3)']);
  assert.equal(run.status, 3);
  const log = savedLog(run);
  assert.equal(header(log, 'exit'), '3');
  assert.match(log, /boom/);
});

test('a dirty tree records a sha256 digest that changes when the tree changes', () => {
  const { dir } = repo();
  writeFileSync(join(dir, 'a.txt'), 'edited\n');
  const first = header(savedLog(record(dir, ['cart', 'one', '--', 'node', '-e', '0'])), 'diff');
  assert.match(first, /^sha256:[0-9a-f]{64}$/);
  writeFileSync(join(dir, 'new.txt'), 'untracked\n');
  const second = header(savedLog(record(dir, ['cart', 'two', '--', 'node', '-e', '0'])), 'diff');
  assert.match(second, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test('--note saves stdin with no cmd or exit lines', () => {
  const { dir, g } = repo();
  const run = record(dir, ['cart', 'review-standards', '--note'], 'Standards: no findings\n');
  assert.equal(run.status, 0);
  const log = savedLog(run);
  assert.equal(header(log, 'cmd'), undefined);
  assert.equal(header(log, 'exit'), undefined);
  assert.equal(header(log, 'sha'), g('rev-parse', 'HEAD'));
  assert.match(log, /\n\nStandards: no findings\n$/);
});

test('.plumb/ lands in info/exclude exactly once and earlier logs never dirty the tree', () => {
  const { dir, g } = repo();
  record(dir, ['cart', 'one', '--', 'node', '-e', '0']);
  const second = savedLog(record(dir, ['cart', 'two', '--', 'node', '-e', '0']));
  assert.equal(header(second, 'diff'), 'clean');
  const exclude = readFileSync(join(dir, g('rev-parse', '--git-path', 'info/exclude')), 'utf8');
  assert.equal(exclude.split('\n').filter((line) => line === '.plumb/').length, 1);
});

test('a bad slug or name, or a missing command, exits 2 with a usage line', () => {
  const { dir } = repo();
  for (const args of [['a/b', 'x', '--', 'true'], ['..', 'x', '--', 'true'], ['cart', 'two words', '--', 'true'], ['cart', 'x', '--']]) {
    const run = record(dir, args);
    assert.equal(run.status, 2, `args ${JSON.stringify(args)}`);
    assert.match(run.stderr, /usage: record\.mjs/);
  }
  assert.throws(() => readdirSync(join(dir, '.plumb')));
});

test('--digest prints the same diff state a log records', () => {
  const { dir } = repo();
  assert.equal(record(dir, ['--digest']).stdout.trim(), 'clean');
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  const digest = record(dir, ['--digest']);
  assert.equal(digest.status, 0);
  assert.match(digest.stdout.trim(), /^sha256:[0-9a-f]{64}$/);
  assert.match(savedLog(record(dir, ['s', 'n', '--note'], 'x')), new RegExp(`^# diff: ${digest.stdout.trim()}$`, 'm'));
});

test('two records with the same name in the same second both survive', () => {
  const { dir } = repo();
  const paths = [1, 2].map(() => record(dir, ['s', 'same', '--note'], 'x').stderr.trim().split('\n').at(-1));
  assert.notEqual(paths[0], paths[1]);
  assert.equal(readdirSync(join(dir, '.plumb', 's', 'evidence')).length, 2);
});

const bashRecorder = fileURLToPath(new URL('../record.sh', import.meta.url));
const bashTest = process.platform === 'win32' ? test.skip : test;
function capture(dir, args, input) {
  return spawnSync('bash', [bashRecorder, 'cli', 'proof', ...args], { cwd: dir, encoding: 'utf8', input });
}

bashTest('shell recorder preserves streams, argv and status and never repeats the command', () => {
  const { dir, g } = repo();
  const run = capture(dir, ['--', 'bash', '-c', 'echo run >> count; echo "$1"; echo warning >&2; exit 7', '_', 'space ; literal']);
  assert.equal(run.status, 7, run.stderr);
  assert.equal(readFileSync(join(dir, 'count'), 'utf8'), 'run\n');
  assert.equal(run.stdout, 'space ; literal\n');
  assert.match(run.stderr, /^warning\n/);
  const log = savedLog(run);
  assert.equal(header(log, 'exit'), '7');
  assert.equal(header(log, 'sha'), g('rev-parse', 'HEAD'));
  assert.equal(header(log, 'diff'), 'clean');
  assert.match(log, /stdout:\nspace ; literal\n/);
  assert.match(log, /stderr:\nwarning\n/);
  assert.equal(g('status', '--porcelain'), '?? count');
});

bashTest('shell proof logs remain distinct and a dirty checkout never claims a clean digest', () => {
  const { dir } = repo();
  writeFileSync(join(dir, 'a.txt'), 'changed');
  const run = capture(dir, ['--', 'printf', 'ok']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(header(savedLog(run), 'diff'), 'dirty-unverified');
  const note = savedLog(capture(dir, ['--note'], 'manual observation'));
  assert.equal(header(note, 'exit'), undefined);
  assert.match(note, /manual observation/);
  assert.equal(readdirSync(join(dir, '.plumb/cli/evidence')).length, 2);
});

bashTest('shell recorder refuses unsafe paths and missing commands before execution', () => {
  const { dir } = repo();
  for (const args of [['../outside', 'x', '--', 'touch', 'ran'], ['a', 'x', '--']]) {
    const result = spawnSync('bash', [bashRecorder, ...args], { cwd: dir });
    assert.equal(result.status, 2);
  }
  symlinkSync(dir, join(dir, '.plumb'));
  const run = capture(dir, ['--', 'touch', 'ran']);
  assert.notEqual(run.status, 0);
  assert.ok(!existsSync(join(dir, 'ran')));
});

test('when Git cannot start the Node recorder reports that the command never ran', () => {
  const { dir } = repo();
  const run = spawnSync(process.execPath, [script, 'cli', 'proof', '--', 'ignored'], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: dir },
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /command did not start/);
  assert.match(run.stderr, /record\.sh/);
});

bashTest('local checks reuse only unchanged successful evidence and never expose environment values', () => {
  const { dir, g } = repo();
  const run = (env = 'never-print-me', arg = 'suite.test.mjs') =>
    spawnSync('bash', [bashRecorder, 'cli', 'suite', '--local', 'node', '--test', arg],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined, TEST_DETAIL: env } });
  writeFileSync(join(dir, 'suite.test.mjs'), 'console.log("executed")\n');
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.doesNotMatch(savedLog(first), /never-print-me/);
  assert.match(run().stderr, /reused:/);
  assert.match(run('changed').stderr, /recorded:/);
  assert.match(run(undefined, './suite.test.mjs').stderr, /recorded:/);
  const log = first.stderr.trim().split('recorded: ').at(-1);
  writeFileSync(log, 'truncated');
  assert.match(run().stderr, /recorded:/);
  writeFileSync(join(dir, 'a.txt'), 'modified');
  assert.match(run().stderr, /recorded:/);
  assert.match(run().stderr, /reused:/);
  writeFileSync(join(dir, 'extra.txt'), 'untracked');
  assert.match(run().stderr, /recorded:/);
  g('commit', '--allow-empty', '-qm', 'checkpoint');
  assert.match(run().stderr, /recorded:/);
  writeFileSync(join(dir, 'suite.test.mjs'), 'throw Error("failed")\n');
  for (let i = 0; i < 2; i++) {
    const bad = run();
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /recorded:/);
  }
});

bashTest('ordinary proofs and commands outside the local test allowlist never hit the cache', () => {
  const { dir } = repo();
  for (const mode of ['--', '--local']) {
    for (let i = 0; i < 2; i++) {
      const run = capture(dir, [mode, 'printf', 'fresh']);
      assert.equal(run.status, 0);
      assert.match(run.stderr, /recorded:/);
    }
  }
});

test('local checks expire at 15 minutes and reject future records or linked logs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'local check-'));
  const log = '# cmd: run\n# exit: 0\n# sha: x\n\nok';
  const digest = createHash('sha256').update(log).digest('hex');
  const path = join(dir, 'sample.log');
  writeFileSync(path, log);
  const save = file => writeFileSync(join(dir, '.local-k'), JSON.stringify({ file, digest, time: 100 }));
  save('sample.log');
  assert.equal(lookup(dir, 'k', 900099), path);
  assert.throws(() => lookup(dir, 'k', 900100), /expired/);
  assert.throws(() => lookup(dir, 'k', 99), /expired/);
  symlinkSync(path, join(dir, 'alias.log'));
  save('alias.log');
  assert.throws(() => lookup(dir, 'k', 101), /invalid log/);
  save('../sample.log');
  assert.throws(() => lookup(dir, 'k', 101), /invalid path/);
  assert.throws(() => checkKey('sha', path, [], [join(dir, 'alias.log')]), /non-regular/);
});
