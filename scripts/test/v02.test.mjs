import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases, compare, compareRounds, score } from '../../evals/run-evals.mjs';
import { pushGate } from '../check-plugin.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'plumb checks '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('router tries Direct after inquiries and prototypes, before bug fixes', () => {
  const router = readFileSync(join(root, 'skills/plumb/SKILL.md'), 'utf8');
  const table = router.split('## 1. Pick the lane')[1].split('## 2.')[0];
  const lanes = [...table.matchAll(/^\| [^|]+ \| (\w+) \|/gm)].map(m => m[1]).slice(1);
  assert.deepEqual(lanes, ['Investigate', 'Prototype', 'Direct', 'Bug', 'Refactor', 'Feature', 'Epic']);
  assert.deepEqual(new Set(cases.map(row => row[2])), new Set(lanes));
});

const answers = cases.map(([id, , lane, rigor]) => ({ id, output: 'lane: ' + lane + ' · rigor: ' + rigor }));
test('wrong lane, wrong rigor, malformed output and missing rows all fail', () => {
  const rows = structuredClone(answers);
  rows[0].output = 'lane: Direct · rigor: Light';
  rows[1].output = 'lane: Bug · rigor: Light';
  rows[2].output = 'Direct';
  rows.pop();
  assert.deepEqual(score(rows).failures.map(f => f.id), ['01', '02', '03', cases.at(-1)[0]]);
  assert.throws(() => score([...answers, answers[0]]), /Duplicate/);
  assert.throws(() => score([{ id: '00' }]), /Unknown/);
});

test('CLI exports blind prompts and scores unordered JSONL with distinct exit codes', t => {
  const cwd = scratch(t);
  const run = (...args) => spawnSync(process.execPath, [join(root, 'evals/run-evals.mjs'), ...args], { cwd, encoding: 'utf8' });
  writeFileSync(join(cwd, 'base.md'), 'baseline');
  const prompts = run('prompts', 'base.md').stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(prompts.map(p => p.id), answers.map(a => a.id));
  for (const [i, row] of prompts.entries()) {
    assert.deepEqual(Object.keys(row), ['id', 'prompt']);
    assert.ok(row.prompt.startsWith('baseline') && row.prompt.endsWith(cases[i][1]));
  }
  const file = join(cwd, 'results.jsonl');
  writeFileSync(file, [...answers].reverse().map(row => JSON.stringify(row)).join('\r\n'));
  assert.equal(run('score', file).status, 0);
  writeFileSync(file, '');
  assert.equal(run('score', file).status, 1);
  writeFileSync(file, '{');
  assert.equal(run('score', file).status, 2);
});

test('diagnostics distinguish missing, non-executable and custom hooks without changing config', t => {
  const cwd = scratch(t);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'core.hooksPath', '.githooks');
  assert.match(pushGate(cwd).join(), /missing/);
  mkdirSync(join(cwd, '.githooks'));
  const hook = join(cwd, '.githooks/pre-push');
  writeFileSync(hook, '#!/bin/sh\n', { mode: 0o644 });
  if (process.platform !== 'win32') assert.match(pushGate(cwd).join(), /chmod/);
  chmodSync(hook, 0o755);
  assert.deepEqual(pushGate(cwd), []);
  git('config', 'core.hooksPath', 'custom');
  assert.match(pushGate(cwd).join(), /custom/);
  assert.equal(git('config', 'core.hooksPath'), 'custom');
});

test('paired trials expose regressions even when scores tie and reject partial metrics', () => {
  const old = answers.map(a => ({ ...a, tokens: 2 }));
  const next = answers.map(a => ({ ...a, tokens: 1 }));
  old[0].output = 'wrong';
  next[1].output = 'wrong';
  const result = compare(old, next.reverse());
  assert.equal(result.before, result.after);
  assert.deepEqual(result.improved, ['01']);
  assert.deepEqual(result.regressed, ['02']);
  assert.deepEqual(result.metrics.tokens, { before: answers.length * 2, after: answers.length });
  assert.throws(() => compare(old, next.slice(1)), /complete/);
  assert.throws(() => compare(old, answers), /tokens/);
});

test('both plugin manifests ship the same version', () => {
  const version = name => JSON.parse(readFileSync(join(root, '.' + name + '-plugin/plugin.json'), 'utf8')).version;
  assert.ok(version('codex'));
  assert.equal(version('codex'), version('claude'));
});

test('48 routing tasks have unique IDs and distinct prompts', () => {
  assert.equal(cases.length, 48);
  assert.equal(new Set(cases.map(row => row[0])).size, cases.length);
  assert.equal(new Set(cases.map(row => row[1])).size, cases.length);
});

test('three rounds track partial improvements, regressions, persistent misses and costs', () => {
  const good = answers.map(row => ({ ...row, tokens: 2 }));
  const misses = (...ids) => good.map(row => ids.includes(row.id) ? { ...row, output: 'wrong' } : row);
  const result = compareRounds([
    [misses('01', '03'), misses('02', '03')],
    [misses('01'), good],
    [good, misses('01')],
  ]);
  assert.equal(result.total, 3 * cases.length);
  assert.equal(result.before, result.total - 3);
  assert.equal(result.after, result.total - 3);
  assert.deepEqual(result.improved, [{ id: '01', before: 1, after: 2 }]);
  assert.deepEqual(result.regressed, [{ id: '02', before: 3, after: 2 }]);
  assert.deepEqual(result.stillFailing, [{ id: '03', before: 2, after: 2 }]);
  assert.deepEqual(result.metrics.tokens, { before: 2 * result.total, after: 2 * result.total });
  assert.throws(() => compareRounds([[good, good], [answers, answers]]), /Missing round metric/);
  assert.throws(() => compareRounds([[good, good.slice(1)]]), /complete/);
  assert.throws(() => compareRounds([]), /paired round/);
});
