import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commands } from '../../hooks/shell-commands.mjs';
import { blockReason as builderReason } from '../../hooks/builder-git-guard.mjs';
import { blockReason as publishReason } from '../../hooks/pr-publish-guard.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const builder = (command) => builderReason({ agent_type: 'plumb:plumb-builder', tool_name: 'Bash', tool_input: { command } });
const publish = (command) => publishReason({ tool_name: 'Bash', tool_input: { command } });

test('commands splits on operators and newlines, keeps quoted text as data, and skips heredoc bodies', () => {
  assert.deepEqual(commands('a "b;c" && d \'e|f\'; g'), [['a', 'b;c'], ['d', 'e|f'], ['g']]);
  assert.deepEqual(commands('cat > t <<EOF\nrm -rf x\nEOF\necho done'), [['cat'], ['echo', 'done']]);
  assert.deepEqual(commands("cat <<-'X'\n\tgit stash\n\tX\nls"), [['cat'], ['ls']]);
  assert.deepEqual(commands('a \\\n  b'), [['a', 'b']]);
  assert.deepEqual(commands('echo $(git stash) `git clean -f`'), [['git', 'stash'], ['git', 'clean', '-f'], ['echo']]);
  assert.deepEqual(commands('bash -c "git stash; ls"'), [['bash', '-c', 'git stash; ls'], ['git', 'stash'], ['ls']]);
  assert.deepEqual(commands('ls # git stash'), [['ls']]);
});

test('the guard blocks gh pr edit and chained comments, and names the fix', () => {
  const reason = (command) => publishReason({ tool_name: 'Bash', tool_input: { command } });
  for (const command of [
    'gh pr edit 194 --repo R --body-file b.md 2>&1 | tail -1',
    'git push -q fork x; gh pr comment 194 --body-file c.md',
    'git -C wt commit -qm x && gh pr comment 194 --body-file c.md',
    'gh api -X PATCH repos/R/pulls/1 -F body=@b; gh pr comment 1 --body-file c.md',
  ]) {
    assert.match(reason(command) ?? '', /pr-publish\.mjs/, command);
  }
  for (const command of [
    'gh pr comment 194 --repo R --body-file c.md',
    'gh pr view 194 --repo R --json body',
    'gh pr edit 194 --add-label bug',
    'git push -q fork x',
  ]) {
    assert.equal(reason(command), null, command);
  }
  assert.equal(publishReason({ tool_name: 'Read', tool_input: {} }), null);
});

// Regressions against the old guards, which ran one regex over the whole command string.
test('the publish guard ignores the command text inside data and catches the forms the regex missed', () => {
  const G = 'gh pr';
  for (const command of [
    `cat > t.py <<EOF\nrun("${G} edit 3 --body x")\nEOF`,
    `echo "${G} comment 1 && git push" > notes.txt`,
    `grep -n "${G} edit .* --body" hooks/*.mjs`,
    `node -e 'run("${G} edit 3 --body x")'`,
  ]) assert.equal(publish(command), null, command);
  for (const command of [
    `${G} edit 3 \\\n --body x`,
    `${G} edit 3 --title "a;b" --body x`,
    `GH_PAGER= ${G} edit 3 --body x`,
    `${G} edit 3 -F b.md`,
    `git -c core.hooksPath=x push && ${G} comment 1 --body-file c.md`,
    `if true; then ${G} edit 3 --body x; fi`,
    `{ ${G} edit 3 --body x; }`,
    `timeout 60 ${G} edit 3 --body x`,
  ]) assert.match(publish(command) ?? '', /pr-publish\.mjs/, command);
});

test('the builder guard blocks the git stash a plumb-builder ran, and nothing else', () => {
  const call = (command, agentType) => builderReason({ agent_type: agentType, agent_id: agentType && 'a1', tool_name: 'Bash', tool_input: { command } });
  // The command the builder ran on the shared checkout.
  assert.match(call('git stash && npm run mocha; git stash pop', 'plumb:plumb-builder'), /run-at\.mjs/);
  for (const c of ['git reset --hard HEAD', 'git checkout -- public/js/cover.js', 'git restore .', 'git clean -fd']) assert.ok(call(c, 'plumb:plumb-builder'), c);
  for (const c of ['git status', 'git diff HEAD', 'git checkout -b feature', 'git commit -m x']) assert.equal(call(c, 'plumb:plumb-builder'), null, c);
  assert.equal(call('git stash', undefined), null);
  assert.equal(call('git stash', 'plumb:plumb-reviewer'), null);
});

test('the builder guard ignores git words in data and catches global options and forced switches', () => {
  for (const command of [
    'echo "never git stash" >> NOTES.md',
    'grep -rn "git reset --hard" docs',
    'git log --grep stash',
    'git checkout -b x',
  ]) assert.equal(builder(command), null, command);
  for (const command of [
    'git -c x=y stash',
    'git --git-dir=.git stash',
    'git --no-pager -C wt reset --hard',
    'git switch -f main',
    'git checkout --force main',
    'cd wt && git stash',
    '{ git stash; }',
    'if true; then git stash; fi',
    'for d in a b; do git -C $d stash; done',
    '! git stash',
    'timeout 60 git stash',
    'xargs -n1 git stash',
    'nice -n 5 git clean -fd',
    'sudo -u me git stash',
    '/usr/bin/git stash',
  ]) assert.ok(builder(command), command);
});

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  const g = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
  g('init', '-q');
  mkdirSync(join(dir, '.plumb'));
  writeFileSync(join(dir, 'README.md'), 'a\n');
  writeFileSync(join(dir, 'main.c'), 'int main(void){return 0;}\n');
  g('add', '.');
  g('commit', '-qm', 'init');
  const hook = (script, input) => execFileSync('sh', ['-c', script.endsWith('.mjs') ? `node "${root}hooks/${script}"` : `"${root}hooks/${script}"`], {
    cwd: dir,
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_PLUGIN_ROOT: root.replace(/\/$/, ''), PLUMB_HOOK: 'on' },
  });
  const start = (session_id = 's1', source = 'startup') => hook('session-start.sh', { session_id, source });
  const stop = (session_id = 's1') => hook('stop-gate.mjs', { session_id, stop_hook_active: false });
  return { dir, g, start, stop };
}

test('the finish gate ignores changes that were already in the tree when the session started', () => {
  const p = project();
  writeFileSync(join(p.dir, 'README.md'), 'a\nuser note\n');
  writeFileSync(join(p.dir, 'notes.md'), 'draft\n');
  assert.match(p.start(), /plumb plugin/);
  assert.equal(p.stop(), '');
  writeFileSync(join(p.dir, 'out.png'), 'png');
  rmSync(join(p.dir, 'notes.md'));
  const blocked = JSON.parse(p.stop());
  assert.equal(blocked.decision, 'block');
  assert.match(blocked.reason, /out\.png/);
  assert.doesNotMatch(blocked.reason, /README\.md/);
  rmSync(p.dir, { recursive: true });
});

test('the finish gate blocks a task edit, even to a file that was already dirty, once per state', () => {
  const p = project();
  writeFileSync(join(p.dir, 'README.md'), 'a\nuser note\n');
  p.start();
  writeFileSync(join(p.dir, 'main.c'), 'int main(void){return 1;}\n');
  assert.equal(JSON.parse(p.stop()).decision, 'block');
  assert.equal(p.stop(), '');
  writeFileSync(join(p.dir, 'README.md'), 'a\nuser note\ntask line\n');
  const blocked = JSON.parse(p.stop());
  assert.match(blocked.reason, /README\.md/);
  assert.match(blocked.reason, /main\.c/);
  rmSync(p.dir, { recursive: true });
});

test('a resumed session keeps its first baseline, and a session with no baseline counts every change', () => {
  const p = project();
  p.start();
  writeFileSync(join(p.dir, 'main.c'), 'changed\n');
  p.start('s1', 'resume');
  assert.equal(JSON.parse(p.stop()).decision, 'block');
  assert.equal(JSON.parse(p.stop('s2')).decision, 'block');
  p.g('commit', '-qam', 'task');
  assert.equal(p.stop(), '');
  rmSync(p.dir, { recursive: true });
});

test('a clear inherits the newest baseline, so work left from before the clear still counts', () => {
  const p = project();
  p.start('s1');
  writeFileSync(join(p.dir, 'main.c'), 'changed\n');
  p.start('s2', 'clear');
  assert.match(JSON.parse(p.stop('s2')).reason, /main\.c/);
  rmSync(p.dir, { recursive: true });
});

test('a repo that becomes a plumb repo mid-session still ignores what was there at the start', () => {
  const p = project();
  rmSync(join(p.dir, '.plumb'), { recursive: true });
  writeFileSync(join(p.dir, 'notes.md'), 'user draft before the session\n');
  p.start();
  // record.mjs creates .plumb/ and excludes it partway through the session.
  mkdirSync(join(p.dir, '.plumb', 'x', 'evidence'), { recursive: true });
  writeFileSync(join(p.dir, '.git', 'info', 'exclude'), '.plumb/\n');
  assert.equal(p.stop(), '');
  writeFileSync(join(p.dir, 'main.c'), 'int main(void){return 2;}\n');
  const blocked = JSON.parse(p.stop());
  assert.match(blocked.reason, /main\.c/);
  assert.doesNotMatch(blocked.reason, /notes\.md/);
  rmSync(p.dir, { recursive: true });
});

test('a builder worktree nested in the project is not the session\'s uncommitted work', () => {
  const p = project();
  p.start();
  // A builder subagent gets a linked worktree inside the project, as Claude Code places it.
  p.g('worktree', 'add', '-q', '-b', 'builder', join(p.dir, '.claude', 'worktrees', 'b1'));
  writeFileSync(join(p.dir, '.claude', 'worktrees', 'b1', 'main.c'), 'builder draft\n');
  assert.equal(p.stop(), '');
  writeFileSync(join(p.dir, 'main.c'), 'int main(void){return 3;}\n');
  const blocked = JSON.parse(p.stop());
  assert.match(blocked.reason, /main\.c/);
  assert.doesNotMatch(blocked.reason, /worktrees/);
  rmSync(p.dir, { recursive: true });
});

test('the configured SessionStart command runs from a copy that lost the execute bit', () => {
  const p = project();
  const copy = mkdtempSync(join(tmpdir(), 'plumb-copy-'));
  for (const sub of ['hooks', 'scripts']) cpSync(join(root, sub), join(copy, sub), { recursive: true });
  chmodSync(join(copy, 'hooks', 'session-start.sh'), 0o644);
  const config = JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8'));
  const command = config.hooks.SessionStart[0].hooks[0].command;
  const out = execFileSync('sh', ['-c', command], {
    cwd: p.dir,
    input: JSON.stringify({ session_id: 'x1', source: 'startup' }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: p.dir, CLAUDE_PLUGIN_ROOT: copy, PLUMB_HOOK: 'on' },
  });
  assert.match(out, /plumb plugin/);
  rmSync(copy, { recursive: true });
  rmSync(p.dir, { recursive: true });
});

test('in a linked worktree the baseline goes to its git dir, never into the work tree', () => {
  const p = project();
  const wt = mkdtempSync(join(tmpdir(), 'gate-wt-'));
  rmSync(wt, { recursive: true });
  p.g('worktree', 'add', '-q', wt);
  execFileSync('sh', ['-c', `"${root}hooks/session-start.sh"`], {
    cwd: wt,
    input: JSON.stringify({ session_id: 'w1', source: 'startup' }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: wt, CLAUDE_PLUGIN_ROOT: root.replace(/\/$/, ''), PLUMB_HOOK: 'on' },
  });
  // git status hides a stray path that contains ".git", so list the work tree itself.
  assert.deepEqual(readdirSync(wt).sort(), ['.git', 'README.md', 'main.c']);
  const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: wt, encoding: 'utf8' }).trim();
  assert.ok(existsSync(join(gitDir, 'plumb', 'baseline-w1')));
  rmSync(wt, { recursive: true });
  rmSync(p.dir, { recursive: true });
});

// A repo with one committed file per name, and a branch `some-branch`, for the main-agent rules.
// Pass `parent` to make the repo its `sub` directory, inside a directory that is not a repo.
function guardRepo(t, files = ['f', 'Lib/_weakrefset.py'], parent = null) {
  const dir = parent ? join(parent, 'sub') : mkdtempSync(join(tmpdir(), 'git-guard-'));
  mkdirSync(dir, { recursive: true });
  t.after(() => rmSync(parent ?? dir, { recursive: true, force: true }));
  const g = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  for (const f of files) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), 'committed\n');
  }
  g('add', '.');
  g('commit', '-qm', 'init');
  g('branch', 'some-branch');
  const edit = (f, text = 'uncommitted fix\n') => writeFileSync(join(dir, f), text);
  const guard = (command, cwd = dir, agent_type) => builderReason({ agent_type, tool_name: 'Bash', tool_input: { command }, cwd });
  return { dir, g, edit, guard };
}

test('the git guard stops the main agent from checking out over an uncommitted file', (t) => {
  const r = guardRepo(t);
  assert.equal(r.guard('git checkout Lib/_weakrefset.py'), null);
  r.edit('Lib/_weakrefset.py');
  const reason = r.guard('git checkout Lib/_weakrefset.py');
  assert.match(reason ?? '', /Lib\/_weakrefset\.py/);
  assert.match(reason, /run-at\.mjs" <ref> \[--with <file>\] -- <cmd>/);
  assert.match(reason, /ask them to run the command themselves/);
  r.edit('f');
  assert.match(r.guard('git checkout main -- f') ?? '', /\bf\b/);
  assert.match(r.guard('git checkout .') ?? '', /_weakrefset/);
  assert.equal(r.guard('git checkout some-branch'), null);
  assert.equal(r.guard('git checkout -b other'), null);
  assert.equal(r.guard('git status'), null);
});

test('the git guard stops a worktree restore over an uncommitted file, but not an unstage', (t) => {
  const r = guardRepo(t);
  assert.equal(r.guard('git restore f'), null);
  r.edit('f');
  assert.match(r.guard('git restore f') ?? '', /\bf\b/);
  assert.match(r.guard('git restore --source=main -W f') ?? '', /\bf\b/);
  assert.match(r.guard('git restore -s main --staged --worktree f') ?? '', /\bf\b/);
  r.g('add', 'f');
  assert.equal(r.guard('git restore --staged f'), null);
  assert.equal(r.guard('git restore -S f'), null);
});

test('the git guard stops a hard reset or forced switch only when tracked changes would be lost', (t) => {
  const r = guardRepo(t);
  const forced = ['git reset --hard', 'git reset --hard HEAD~0', 'git checkout -f some-branch', 'git checkout --force main', 'git switch -f some-branch', 'git switch --discard-changes main'];
  for (const c of forced) assert.equal(r.guard(c), null, c);
  writeFileSync(join(r.dir, 'untracked'), 'x\n');
  for (const c of forced) assert.equal(r.guard(c), null, c);
  r.edit('f');
  for (const c of forced) assert.match(r.guard(c) ?? '', /the working tree/, c);
  assert.equal(r.guard('git reset --soft HEAD'), null);
  assert.equal(r.guard('git switch some-branch'), null);
  // A branch name glued to -b or -c is a value, not more flags: the f in "feature" is not --force.
  for (const c of ['git checkout -bfeature', 'git checkout -Bfix', 'git switch -cfeature']) {
    assert.equal(r.guard(c), null, c);
    assert.equal(r.guard(c, r.dir, 'plumb:plumb-builder'), null, `builder: ${c}`);
  }
  assert.match(r.guard('git checkout -qf some-branch') ?? '', /the working tree/);
  assert.ok(r.guard('git checkout -qf some-branch', r.dir, 'plumb:plumb-builder'));
});

test('the git guard sees an assume-unchanged edit that git status hides, and lets a skip-worktree edit through', (t) => {
  const r = guardRepo(t);
  r.edit('f');
  r.g('update-index', '--assume-unchanged', 'f');
  assert.equal(r.g('status', '--porcelain'), '');
  for (const c of ['git reset --hard', 'git checkout -f some-branch', 'git switch -f some-branch']) {
    assert.match(r.guard(c) ?? '', /the working tree \(f\)/, c);
  }
  for (const c of ['git checkout f', 'git checkout -- f', 'git restore f', 'git checkout .']) assert.match(r.guard(c) ?? '', /\bf\b/, c);
  assert.equal(r.guard('git checkout -- Lib/_weakrefset.py'), null);
  // From a subdirectory, git reports paths both relative to it and to the top.
  r.edit('Lib/_weakrefset.py');
  r.g('update-index', '--assume-unchanged', 'Lib/_weakrefset.py');
  const lib = join(r.dir, 'Lib');
  assert.match(r.guard('git checkout -- _weakrefset.py', lib) ?? '', /_weakrefset/);
  assert.match(r.guard('git reset --hard', lib) ?? '', /Lib\/_weakrefset\.py/);
  assert.match(r.guard('git -C Lib restore _weakrefset.py') ?? '', /_weakrefset/);
  r.edit('Lib/_weakrefset.py', 'committed\n');
  // These commands leave a skip-worktree file alone, so its edit is not at risk.
  r.g('update-index', '--no-assume-unchanged', 'f');
  r.g('update-index', '--skip-worktree', 'f');
  assert.equal(r.guard('git reset --hard'), null);
  assert.equal(r.guard('git checkout -- f'), null);
});

test('the git guard stops a forced clean only when it would remove something', (t) => {
  const r = guardRepo(t);
  for (const c of ['git clean -fd', 'git clean -xfd', 'git clean --force']) assert.equal(r.guard(c), null, c);
  mkdirSync(join(r.dir, 'scratch'));
  writeFileSync(join(r.dir, 'scratch', 'notes.txt'), 'draft\n');
  assert.match(r.guard('git clean -fd') ?? '', /scratch/);
  assert.match(r.guard('git clean -d --force -- scratch') ?? '', /scratch/);
  assert.equal(r.guard('git clean -f'), null, 'without -d, git clean leaves the untracked directory');
  assert.equal(r.guard('git clean -n -d'), null);
  assert.equal(r.guard('git clean -fdn'), null);
  assert.equal(r.guard('git clean -fd --dry-run'), null);
  assert.equal(r.guard('git clean -fd -- f'), null);
});

test('the git guard probes the repo the command runs in, and allows outside a repo', (t) => {
  const outer = mkdtempSync(join(tmpdir(), 'git-guard-outer-'));
  const r = guardRepo(t, ['f'], outer);
  r.edit('f');
  assert.equal(r.guard('git checkout f', outer), null, 'outer is not a repo');
  for (const c of ['git -C sub checkout f', 'git -C . -C sub checkout f', 'cd sub && git checkout f', 'cd sub; git -C . restore f', `cd ${r.dir} && git reset --hard`]) {
    assert.match(r.guard(c, outer) ?? '', /\bf\b/, c);
  }
  assert.equal(r.guard('cd sub && cd .. && git checkout f', outer), null);
  assert.equal(r.guard('git checkout f', join(outer, 'missing')), null);
});

test('the git guard never runs config from the command while it probes', (t) => {
  const r = guardRepo(t);
  r.edit('f');
  const marker = join(r.dir, 'PROBED');
  r.guard(`git -c core.fsmonitor="touch ${marker}" checkout f`);
  assert.equal(existsSync(marker), false);
  assert.equal(r.guard('git --git-dir=elsewhere checkout f'), null, 'another git dir is ambiguous, so allow');
});

test('the builder guard blocks git checkout <path> without --, even on a clean file', (t) => {
  const r = guardRepo(t);
  const asBuilder = (command) => r.guard(command, r.dir, 'plumb:plumb-builder');
  r.g('branch', 'f');
  for (const c of ['git checkout Lib/_weakrefset.py', 'git checkout main Lib/_weakrefset.py', 'git checkout f', 'git checkout no-such-thing', 'git -C . checkout Lib']) {
    assert.match(asBuilder(c) ?? '', /may not run `git checkout`/, c);
  }
  for (const c of ['git checkout some-branch', 'git checkout -', 'git checkout HEAD~0', 'git checkout -b x', 'git checkout -q main']) {
    assert.equal(asBuilder(c), null, c);
  }
});
