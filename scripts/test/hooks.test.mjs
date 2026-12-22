import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.match(reason, /run-at\.mjs" <ref> \[--with <file>\] \[--link <ignored folder>\] -- <cmd>/);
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

test('the git guard stops any agent stashing the checkout to run something and popping it back', () => {
  const call = (command) => builderReason({ tool_name: 'Bash', tool_input: { command } });
  for (const command of [
    // The command that swapped a user's checkout to test the base.
    'git stash -q -u && (GOOS=windows go build -o /dev/null . ; echo base-windows rc=$?); git stash pop -q; git status --short | wc -l',
    'git stash push -q -m tag a.zc && ./zc check a.zc 2>&1 | grep error; git stash pop -q',
    'git -C wt stash && make -C wt; git -C wt stash apply',
    'git stash save x; for i in 1 2; do npm test; done; git stash pop',
  ]) assert.match(call(command) ?? '', /run-at\.mjs" <ref>/, command);
  for (const command of [
    'git stash',
    'git stash push -u -m tag',
    'git stash pop',
    'git stash list; make; git stash pop',
    'git stash pop; make; git stash',
    // Moving the branch under the edits is what a stash is for, and run-at cannot do it.
    'git stash && git merge --ff-only v0.10.39 | tail -3; git stash pop',
    'git stash -u; cd sub && git pull --rebase && echo ok; git stash pop',
    'git commit -m "git stash; make; git stash pop"',
    'git stash || exit 1; git pull --rebase 2>&1 | sed -n 1,3p; git stash pop',
    'set +e; git stash; for b in a b; do git fetch origin $b; echo $b; done; ls; sleep 1; git stash pop',
  ]) assert.equal(call(command), null, command);
  assert.equal(call('git stash && gh pr checkout 12 && git stash pop'), null);
  assert.ok(call('git stash; for i in 1 2; do ./run $i; done; git stash pop'));
  // run-at can bisect, since a throwaway worktree has its own HEAD.
  assert.ok(call('git stash; git bisect start HEAD v1; git bisect run make test; git bisect reset; git stash pop'));
});
