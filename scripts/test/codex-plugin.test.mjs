import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const json = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'plumb codex '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const manifest = json('.codex-plugin/plugin.json');
  const { hooks } = json(manifest.hooks);
  const call = (event, payload, options = {}) => hooks[event][0].hooks.map(({ command }) => spawnSync('sh', ['-c', command], {
    input: JSON.stringify({ cwd, hook_event_name: event, session_id: cwd, ...payload }),
    cwd: tmpdir(),
    encoding: 'utf8',
    env: { ...process.env, PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: '', CLAUDE_PROJECT_DIR: tmpdir(), PLUMB_HOOK: 'on', ...options },
  }));
  return { cwd, call };
}

test('the Codex marketplace points to a native manifest and the shared skills', () => {
  const marketplace = json('.agents/plugins/marketplace.json');
  const [plugin] = marketplace.plugins;
  const manifest = json(join(plugin.source.path, '.codex-plugin/plugin.json'));
  assert.equal(plugin.source.source, 'local');
  assert.equal(manifest.name, plugin.name);
  assert.ok(existsSync(join(root, plugin.source.path, manifest.skills, 'plumb', 'SKILL.md')));
  assert.ok(existsSync(join(root, plugin.source.path, manifest.hooks)));
});

test('Codex startup gives the install path, and PLUMB_HOOK=off silences it', (t) => {
  const { call } = fixture(t);
  const [start] = call('SessionStart', { source: 'startup' });
  assert.equal(start.status, 0, start.stderr);
  const context = JSON.parse(start.stdout).hookSpecificOutput;
  assert.equal(context.hookEventName, 'SessionStart');
  assert.ok(context.additionalContext.includes(root));
  assert.equal(call('SessionStart', { source: 'startup' }, { PLUMB_HOOK: 'off' })[0].stdout, '');
});

test('Codex Bash hooks keep the PR publishing guard', (t) => {
  const { call } = fixture(t);
  const [denied] = call('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'gh pr edit 1 --body x' } });
  assert.equal(denied.status, 2);
  assert.match(denied.stderr, /pr-publish\.mjs/);
});

test('Codex Bash hooks stop a checkout over an uncommitted file in the payload cwd', (t) => {
  const { cwd, call } = fixture(t);
  const g = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd });
  g('init', '-q');
  writeFileSync(join(cwd, 'fix.py'), 'committed\n');
  g('add', '.');
  g('commit', '-qm', 'init');
  const checkout = { tool_name: 'Bash', tool_input: { command: 'git checkout fix.py' } };
  const guard = (results) => results.find((r) => r.status !== 0) ?? results.at(-1);
  assert.equal(guard(call('PreToolUse', checkout)).status, 0);
  writeFileSync(join(cwd, 'fix.py'), 'uncommitted fix\n');
  const denied = guard(call('PreToolUse', checkout));
  assert.equal(denied.status, 2);
  assert.match(denied.stderr, /fix\.py/);
  assert.match(denied.stderr, /run-at\.mjs/);
});

test('Codex PostToolUse reads labels back after gh adds them', (t) => {
  const { call } = fixture(t);
  const bin = mkdtempSync(join(tmpdir(), 'plumb gh '));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const url = 'https://github.com/o/r/issues/1';
  const payload = { tool_name: 'Bash', tool_input: { command: 'gh issue create -l bug' }, tool_response: url };
  const [readback] = call('PostToolUse', payload, { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(readback.status, 0, readback.stderr);
  const out = JSON.parse(readback.stdout);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /issues\/1: bug/);
});
