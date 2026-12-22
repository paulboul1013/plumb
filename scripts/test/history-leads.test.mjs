import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../history-leads.mjs', import.meta.url));

// A repo, plus a `gh` on PATH that answers `repo view` and `api graphql` from files and logs its arguments.
function repo(t, { view = { nameWithOwner: 'o/r', parent: null }, prs = [], gh = 'ok', remote = 'https://github.com/o/r.git' } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'history-leads-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'repo');
  const bin = join(base, 'bin');
  mkdirSync(dir);
  mkdirSync(bin);
  writeFileSync(join(base, 'view.json'), JSON.stringify(view));
  writeFileSync(join(base, 'prs.json'), JSON.stringify({ data: { viewer: { login: 'me' }, search: { nodes: prs } } }));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${base}/calls'
[ ${gh} = ok ] || { echo 'gh: not logged in' >&2; exit 4; }
case "$1" in repo) cat '${base}/view.json';; api) cat '${base}/prs.json';; esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  const git = (args, env = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'me']);
  git(['config', 'user.email', 'me@localhost']);
  if (remote) git(['remote', 'add', 'origin', remote]);
  const commit = (message, files, { daysAgo = 1, email = 'me@localhost' } = {}) => {
    for (const file of files) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), message + Math.random());
    }
    git(['add', '-A']);
    const date = new Date(Date.now() - daysAgo * 86400e3).toISOString();
    git(['commit', '-q', '-m', message], { GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    return git(['rev-parse', '--short', 'HEAD']);
  };
  const run = (...args) => {
    const result = spawnSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
    return { ...result, calls: existsSync(join(base, 'calls')) ? readFileSync(join(base, 'calls'), 'utf8') : '' };
  };
  return { base, dir, git, commit, run };
}

const by = (login, body, type = 'User') => ({ author: { login, __typename: type }, body });

test('it lists my own recent fix and revert commits with the reason, and the files fixed more than once', (t) => {
  const { commit, run } = repo(t);
  const old = commit('fix: ancient', ['src/a.js'], { daysAgo: 400 });
  const first = commit('fix(parser): skip nested repos\n\ngit lists them\nwith a slash.\n\nSecond paragraph.', ['src/a.js', 'test/a.test.js'], { daysAgo: 9 });
  const feature = commit('feat: add fixtures', ['src/a.js'], { daysAgo: 8 });
  const fixture = commit('fixture data', ['src/a.js'], { daysAgo: 7 });
  const other = commit('fix: by someone else', ['src/a.js'], { daysAgo: 6, email: 'you@localhost' });
  const second = commit('Fixed the 中文 path', ['src/a.js', 'src/中文.js', 'test/a.test.js'], { daysAgo: 5 });
  const revert = commit('Revert "feat: add fixtures"', ['src/b.js'], { daysAgo: 4 });
  const { status, stdout, stderr } = run();
  assert.equal(status, 0, stderr);
  for (const sha of [first, second, revert]) assert.match(stdout, new RegExp(`^- ${sha} `, 'm'));
  for (const sha of [old, feature, fixture, other]) assert.doesNotMatch(stdout, new RegExp(sha));
  assert.match(stdout, /git lists them with a slash\./);
  assert.doesNotMatch(stdout, /Second paragraph/);
  assert.match(stdout, /src\/中文\.js/);
  assert.match(stdout, new RegExp(`^- src/a\\.js: 2 \\(${second}, ${first}\\)$`, 'm'));
  // Every fix adds a test, so a test file fixed twice says nothing.
  assert.doesNotMatch(stdout, /^- test\/a\.test\.js/m);
  assert.match(run('--days', '500').stdout, new RegExp(old));
});

test('it shows what other people wrote on my pull requests, in the parent of a fork too', (t) => {
  const long = `The fix is in the wrong place. ${'x'.repeat(2000)}`;
  const { run } = repo(t, {
    view: { nameWithOwner: 'me/r', parent: { name: 'r', owner: { login: 'up' } } },
    prs: [{
      number: 7, title: 'codegen: read a field', state: 'MERGED', url: 'https://github.com/up/r/pull/7',
      comments: { nodes: [by('maintainer', long), by('me', 'my own reply'), by('ci', 'coverage 90%', 'Bot'), { author: null, body: 'from a deleted account' }] },
      reviews: { nodes: [{ ...by('maintainer', 'One case is missing.'), state: 'CHANGES_REQUESTED' }, { ...by('maintainer', ''), state: 'APPROVED' }] },
      reviewThreads: { nodes: [{ path: 'src/a.c', comments: { nodes: [by('maintainer', 'This\n\nleaks.')] } }] },
    }, { number: 8, title: 'quiet', state: 'OPEN', url: 'https://github.com/up/r/pull/8', comments: { nodes: [] }, reviews: { nodes: [] }, reviewThreads: { nodes: [] } }],
  });
  const { status, stdout, stderr, calls } = run();
  assert.equal(status, 0, stderr);
  assert.match(calls, /repo:me\/r repo:up\/r/);
  assert.match(calls, /author:@me/);
  assert.match(stdout, /pull\/7/);
  assert.match(stdout, /maintainer: The fix is in the wrong place\./);
  assert.match(stdout, /maintainer \(CHANGES_REQUESTED\): One case is missing\./);
  assert.match(stdout, /maintainer on src\/a\.c: This leaks\./);
  assert.match(stdout, /from a deleted account/);
  for (const absent of [/my own reply/, /coverage 90%/, /pull\/8/, /x{1000}/]) assert.doesNotMatch(stdout, absent);
});

test('it says so when pull requests were not read, instead of showing none', (t) => {
  const broken = repo(t, { gh: 'broken' });
  const sha = broken.commit('fix: one', ['a.js']);
  const failed = broken.run();
  assert.equal(failed.status, 0);
  assert.match(failed.stdout, new RegExp(sha));
  assert.match(failed.stdout, /not read: .*gh: not logged in/);
  const local = repo(t, { remote: null });
  local.commit('feat: one', ['a.js']);
  const none = local.run();
  assert.equal(none.status, 0);
  assert.match(none.stdout, /not read: .*no GitHub remote/);
  assert.equal(none.calls, '');
  assert.match(none.stdout, /none in the last 90 days/);
});

test('it reads another repo by path, and rejects a bad path or number', (t) => {
  const { base, dir, commit, run } = repo(t);
  const sha = commit('fix: one', ['a.js']);
  const there = spawnSync('node', [script, dir], { cwd: base, encoding: 'utf8', env: { ...process.env, PATH: `${join(base, 'bin')}${delimiter}${process.env.PATH}` } });
  assert.match(there.stdout, new RegExp(sha));
  assert.equal(run('--days', 'soon').status, 2);
  const outside = run(base);
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /not a git repo/);
});
