import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSample } from '../../evals/work-sample.mjs';

function setup(t, skill) {
  const { cwd, task } = createSample(skill);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.ok(task);
  assert.equal(existsSync(join(cwd, 'work-samples.json')), false);
  assert.ok(existsSync(join(cwd, '.lab/scripts/record.sh')));
  const run = (command, ...args) => spawnSync(command, args, { cwd, encoding: 'utf8' });
  assert.equal(run('git', 'status', '--porcelain').stdout, '');
  return { cwd, run, node: (...args) => run(process.execPath, ...args) };
}

test('align fixture settles the delimiter and leaves duplicate policy open', t => {
  const { cwd } = setup(t, 'align');
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'config.json'))), { delimiter: ';', locked: true });
  assert.match(readFileSync(join(cwd, 'product.md'), 'utf8'), /Duplicate emails are possible/);
  assert.throws(() => createSample('unknown'), /Choose/);
});

test('diagnose fixture reproduces the bug and has a passing control', t => {
  const { node } = setup(t, 'diagnose');
  assert.equal(node('rank.mjs', '14', '3').stdout.trim(), '14,3');
  assert.equal(node('rank.mjs', '4', '3').stdout.trim(), '3,4');
});

test('prove fixture prints the expected error but exits with the wrong status', t => {
  const { node } = setup(t, 'prove');
  const good = node('app.mjs', '7');
  assert.equal(good.stdout.trim(), 'total=14');
  assert.equal(good.status, 0);
  const bad = node('app.mjs', 'nope');
  assert.equal(bad.stderr.trim(), 'invalid');
  assert.equal(bad.status, 0);
});

test('retro fixture replays both failure and repair pairs using the same check', t => {
  const { node, run, cwd } = setup(t, 'retro');
  const commits = run('git', 'rev-list', '--reverse', 'HEAD').stdout.trim().split('\n');
  assert.equal(commits.length, 4);
  const outcomes = commits.map(sha => {
    writeFileSync(join(cwd, 'input.json'), run('git', 'show', sha + ':catalog.json').stdout);
    return node('validate.mjs', 'input.json').status;
  });
  assert.deepEqual(outcomes, [1, 0, 1, 0]);
  assert.equal(JSON.parse(readFileSync(join(cwd, 'package.json'))).scripts.check, 'node --check validate.mjs');
});
