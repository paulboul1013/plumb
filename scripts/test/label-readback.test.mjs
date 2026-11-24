import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { labelRequests, missingReason, readbackReason } from '../../hooks/label-readback.mjs';

const hook = fileURLToPath(new URL('../../hooks/label-readback.mjs', import.meta.url));
const ISSUE = 'https://github.com/zenc-lang-ce/zenc/issues/363';
const CREATE = 'gh issue create --repo zenc-lang-ce/zenc --title t --body-file b.md --label bug';

test('a created issue whose label gh dropped names the label and the fix', () => {
  const requests = labelRequests(CREATE, `${ISSUE}\n`);
  assert.deepEqual(requests, [{ kind: 'issue', target: ISSUE, repo: 'zenc-lang-ce/zenc', labels: ['bug'] }]);
  const reason = missingReason(requests, () => []);
  assert.match(reason, /bug/);
  assert.match(reason, /363/);
  assert.match(reason, /triage permission/);
  assert.match(reason, /Do not tell the user/);
  assert.match(reason, /maintainer/);
  assert.equal(missingReason(requests, () => ['bug']), null);
  assert.equal(missingReason(requests, () => ['Bug']), null);
});

test('labelRequests reads every label form, repo form, and the edit target', () => {
  const pr = 'https://github.com/o/r/pull/7';
  assert.deepEqual(labelRequests('gh pr create -R o/r -l a,b --label=c -l " d "', `Creating\n${pr}\n`),
    [{ kind: 'pr', target: pr, repo: 'o/r', labels: ['a', 'b', 'c', 'd'] }]);
  assert.deepEqual(labelRequests('gh issue edit 12 --repo=o/r --add-label x --add-label=y,z', ''),
    [{ kind: 'issue', target: '12', repo: 'o/r', labels: ['x', 'y', 'z'] }]);
  assert.deepEqual(labelRequests(`gh pr edit --title "a b" ${pr} --add-label x`, ''),
    [{ kind: 'pr', target: pr, repo: null, labels: ['x'] }]);
  assert.deepEqual(labelRequests('cd repo && sudo gh issue edit 3 4 --add-label x', '').map((r) => r.target), ['3', '4']);
});

test('labelRequests skips a create that printed no URL of its kind and commands that only mention gh', () => {
  assert.deepEqual(labelRequests(CREATE, 'could not create\n'), []);
  assert.deepEqual(labelRequests(CREATE, 'https://github.com/o/r/pull/1\n'), []);
  assert.deepEqual(labelRequests('gh issue create --title t', `${ISSUE}\n`), []);
  assert.deepEqual(labelRequests('gh issue edit 3 --remove-label x', ''), []);
  for (const command of [
    `echo "${CREATE}"`,
    `grep -n 'gh issue create --label bug' notes.md`,
    `git commit -m "gh pr edit 3 --add-label x"`,
    `cat <<EOF\n${CREATE}\nEOF`,
    `# ${CREATE}`,
  ]) assert.deepEqual(labelRequests(command, `${ISSUE}\n`), [], command);
});

test('two creates in one command each take their own URL in order', () => {
  const second = 'https://github.com/o/r/issues/2';
  const requests = labelRequests('gh issue create -l a && gh issue create -l b', `${ISSUE}\n${second}\n`);
  assert.deepEqual(requests.map((r) => [r.target, r.labels]), [[ISSUE, ['a']], [second, ['b']]]);
  assert.equal(missingReason(requests, ({ target }) => (target === second ? [] : ['a'])), `These labels were not applied: ${second}: b. gh does not fail when the account lacks triage permission on the repo, it drops the label. Do not tell the user they were added. Ask a maintainer to add them in a comment instead.`);
});

test('missingReason says to read the labels back when the read fails', () => {
  const reason = missingReason(labelRequests(CREATE, ISSUE), () => { throw new Error('HTTP 502'); });
  assert.match(reason, /could not be read back/);
  assert.ok(reason.includes(`gh issue view ${ISSUE} --json labels`), reason);
});

test('readbackReason reads only Bash calls, from the session cwd, for every response shape', () => {
  const seen = [];
  const view = (request) => { seen.push(request); return []; };
  const edit = { tool_name: 'Bash', cwd: '/work/repo', tool_input: { command: 'gh issue edit 3 --add-label x' } };
  assert.match(readbackReason(edit, view), /3: x/);
  assert.equal(seen[0].cwd, '/work/repo');
  assert.equal(readbackReason({ ...edit, tool_name: 'Read' }, view), null);
  for (const tool_response of [`${ISSUE}\n`, { stdout: `${ISSUE}\n` }, { output: `${ISSUE}\n` }]) {
    assert.match(readbackReason({ tool_name: 'Bash', tool_input: { command: CREATE }, tool_response }, view) ?? '', /bug/);
  }
  assert.equal(seen.at(-1).cwd, null);
});

function fakeGh(t, labels) {
  const bin = mkdtempSync(join(tmpdir(), 'plumb gh '));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const log = join(bin, 'args');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${log}"\npwd > "${log}.cwd"\nprintf '${labels}'\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { bin, log };
}

const runHook = (bin, payload, env = {}) => spawnSync('node', [hook], {
  input: JSON.stringify(payload),
  encoding: 'utf8',
  env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PLUMB_HOOK: 'on', ...env },
});

test('the hook process reads the labels through gh and blocks with the missing one', (t) => {
  const { bin, log } = fakeGh(t, 'docs\\n');
  const payload = { tool_name: 'Bash', tool_input: { command: CREATE }, tool_response: { stdout: `${ISSUE}\n`, stderr: '' } };
  const run = runHook(bin, payload);
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /issues\/363: bug/);
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['issue', 'view', ISSUE, '--repo', 'zenc-lang-ce/zenc', '--json', 'labels', '-q', '.labels[].name']);
  assert.equal(runHook(bin, payload, { PLUMB_HOOK: 'off' }).stdout, '');
  assert.equal(runHook(bin, { ...payload, tool_response: ISSUE }).status, 0);
  assert.match(runHook(bin, { ...payload, tool_response: { output: ISSUE } }).stdout, /bug/);
});

test('the Claude Code PostToolUse entry runs the hook on Bash', (t) => {
  const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
  const [entry] = JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8')).hooks.PostToolUse;
  assert.equal(entry.matcher, 'Bash');
  const { bin } = fakeGh(t, '');
  const run = spawnSync('sh', ['-c', entry.hooks[0].command], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: CREATE }, tool_response: { stdout: ISSUE } }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: root, PATH: `${bin}:${process.env.PATH}`, PLUMB_HOOK: 'on' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(JSON.parse(run.stdout).reason, /bug/);
});

test('the hook process prints nothing when gh shows the label', (t) => {
  const { bin } = fakeGh(t, 'BUG\\n');
  const run = runHook(bin, { tool_name: 'Bash', tool_input: { command: CREATE }, tool_response: { stdout: ISSUE } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '');
});

test('the hook process reads a bare issue number back from the session cwd', (t) => {
  const { bin, log } = fakeGh(t, '');
  const cwd = mkdtempSync(join(tmpdir(), 'plumb repo '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = runHook(bin, { tool_name: 'Bash', cwd, tool_input: { command: 'gh issue edit 3 --add-label x' }, tool_response: { stdout: '' } });
  assert.match(JSON.parse(run.stdout).reason, /3: x/);
  assert.equal(readFileSync(`${log}.cwd`, 'utf8').trim(), realpathSync(cwd));
});
