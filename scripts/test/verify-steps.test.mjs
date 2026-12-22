import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'docs/agents/verify.md';

function repo(t, { ignore = '' } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'verify-steps-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'app');
  const write = (path, text, at = dir) => { mkdirSync(dirname(join(at, path)), { recursive: true }); writeFileSync(join(at, path), text); return join(at, path); };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: dir, encoding: 'utf8' });
  write('src/main.c', 'int main(void) { return 0; }\n');
  write('.gitignore', `/build/\n${ignore}`);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'app');
  const run = (args, cwd = dir) => spawnSync('node', [join(root, 'scripts/verify-steps.mjs'), ...args], { cwd, encoding: 'utf8' });
  const worktree = () => { git('worktree', 'add', '-q', '--detach', join(base, 'side')); return join(base, 'side'); };
  return { base, dir, write, git, run, worktree };
}

const STEPS = `# How to verify app

## Launch

\`\`\`bash
make && ls build/app
\`\`\`

## Check the instance

\`build/app --version\` prints the commit you built.

## Features

### Greets by name

Run:

\`\`\`bash
build/app hello < src/main.c
# not a heading
\`\`\`

Passes when: it prints \`hello\` and exits 0.
Proven: 2026-12-22 at 1a2b3c4

## Evidence

Save the output with \`record.mjs\`.

## Clean up

Nothing stays running.
`;

test('find names the place to create the steps when the project has none', (t) => {
  const { dir, run } = repo(t);
  const { status, stdout, stderr } = run(['find'], join(dir, 'src'));
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^none/);
  assert.ok(stdout.includes(join(dir, FILE)), stdout);
});

test('find prints saved steps and the project\'s own verify skills, each once', (t) => {
  const { dir, write, run } = repo(t);
  write('.agents/skills/window-verification/SKILL.md', 'x');
  write('.agents/skills/style/SKILL.md', 'x');
  write('.claude/skills/verify/SKILL.md', 'x');
  symlinkSync('../../.agents/skills/window-verification', join(dir, '.claude/skills/window-verification'));
  const skills = run(['find']).stdout;
  assert.equal(skills.match(/window-verification/g).length, 1, skills);
  assert.match(skills, /skill: .*\.claude\/skills\/verify\/SKILL\.md/);
  assert.doesNotMatch(skills, /style/);
  // A skill with "verify" in its name may be about something else, so the place for new steps is still named.
  assert.ok(skills.trim().split('\n').at(-1).endsWith(join(dir, FILE)), skills);
  const file = write(FILE, STEPS);
  assert.ok(run(['find']).stdout.startsWith(`steps: ${file}\n`));
});

test('from a worktree, ignored steps are found and created in the main checkout', (t) => {
  const { dir, write, run, worktree } = repo(t, { ignore: 'docs/\n' });
  const side = worktree();
  const none = run(['find'], side).stdout;
  assert.match(none, /^none/);
  assert.ok(none.includes(join(dir, FILE)), none);
  const file = write(FILE, STEPS);
  assert.equal(run(['find'], side).stdout, `steps: ${file}\n`);
});

test('from a worktree, steps that git tracks are this worktree\'s own', (t) => {
  const { write, git, run, worktree } = repo(t);
  assert.ok(run(['find'], worktree()).stdout.includes(join('side', FILE)));
  write(FILE, STEPS);
  git('add', '-A');
  git('commit', '-q', '-m', 'steps');
  git('worktree', 'add', '-q', '--detach', join('..', 'other'));
  assert.match(run(['find'], join(dirname(git('rev-parse', '--show-toplevel').trim()), 'other')).stdout, /^steps: \S*other\/docs\/agents\/verify\.md\n$/);
});

test('find reports a no from the user, unless steps exist by now', (t) => {
  const { write, git, run, worktree } = repo(t);
  git('config', 'plumb.verifySteps', 'no');
  assert.match(run(['find'], worktree()).stdout, /^none saved, and the user does not want/);
  write(FILE, STEPS);
  assert.match(run(['find']).stdout, /^steps: /);
});

test('check accepts complete steps, also from a worktree that lacks the file', (t) => {
  const { write, run, worktree } = repo(t, { ignore: 'docs/\n' });
  const file = write(FILE, STEPS);
  for (const cwd of [undefined, worktree()]) {
    const { status, stdout } = run(['check', file], cwd);
    assert.equal(status, 0, stdout);
    assert.match(stdout, /^ok/);
  }
});

test('check names each part that is missing', (t) => {
  const { write, run } = repo(t);
  const expect = (text, ...patterns) => {
    const { status, stdout } = run(['check', write(FILE, text)]);
    assert.equal(status, 1, stdout);
    for (const pattern of patterns) assert.match(stdout, pattern);
    assert.equal(stdout.trim().split('\n').length, patterns.length, stdout);
  };
  expect(STEPS.replace('## Clean up', '## After'), /no "## Clean up" section/);
  expect(STEPS.replace('Nothing stays running.', ''), /"## Clean up" is empty/);
  expect(STEPS.replace('`build/app --version` prints', 'The version prints'), /"## Check the instance" has no command/);
  expect(STEPS.replace('Passes when: it prints `hello` and exits 0.\n', ''), /"Greets by name" has no "Passes when:"/);
  expect(STEPS.replace('Proven: 2026-12-22 at 1a2b3c4', 'Proven: soon'), /"Greets by name" has no "Proven: YYYY-MM-DD at <commit>"/);
  expect(STEPS.replace(/Run:\n\n```bash[\s\S]*?```\n/, ''), /"Greets by name" has no "Run:"/);
  expect(STEPS.replace(/### Greets[\s\S]*?(?=## Evidence)/, 'None yet.\n\n'), /"## Features" lists no feature/);
});

test('check reports a tracked file that was deleted, moved, or removed with its whole folder', (t) => {
  const { dir, write, git, run } = repo(t);
  write('scripts/start.sh', 'x');
  write('run.sh', 'x');
  git('add', '-A');
  git('commit', '-q', '-m', 'scripts');
  const file = write(FILE, STEPS.replace('make && ls build/app', './run.sh && sh scripts/start.sh && cat src/main.c new.txt'));
  assert.equal(run(['check', file]).status, 0);
  const expect = (...paths) => {
    const { status, stdout } = run(['check', file]);
    assert.equal(status, 1, stdout);
    assert.deepEqual(stdout.trim().split('\n').map((line) => line.match(/^line \d+: (\S+) does not exist/)?.[1]), paths);
  };
  rmSync(join(dir, 'src/main.c'));
  expect('src/main.c');
  rmSync(join(dir, 'run.sh'));
  expect('run.sh', 'src/main.c');
  git('checkout', '-q', '--', 'src/main.c');
  git('mv', 'scripts', 'tools');
  git('add', '-A', '--', 'run.sh', 'tools');
  git('commit', '-q', '-m', 'move');
  expect('run.sh', 'scripts/start.sh');
  // The same name further down is not the file the step runs from the repo root.
  mkdirSync(join(dir, 'packages'));
  git('mv', 'src', 'packages/src');
  git('commit', '-q', '-m', 'move deeper');
  expect('run.sh', 'scripts/start.sh', 'src/main.c');
  // After a cd, a path is relative to that folder, until the next block starts at the repo root again.
  write(FILE, STEPS.replace('make && ls build/app', 'cd packages && cat src/main.c\ncat src/main.c').replace('< src/main.c', ''));
  assert.match(run(['check', file]).stdout, /^ok/);
  write(FILE, STEPS.replace('make && ls build/app', 'cd packages && cat src/main.c'));
  expect('src/main.c');
});

test('check sees a file deleted on a merged branch, and names with other letters or a test id', (t) => {
  const { dir, write, git, run } = repo(t);
  git('checkout', '-q', '-b', 'side');
  for (const path of ['src/seed.sh', '工具/啟動.sh', 'tests/test_a.py']) write(path, 'x');
  git('add', '-A');
  git('commit', '-q', '-m', 'add');
  const file = write(FILE, STEPS.replace('make &&', 'src/seed.sh && 工具/啟動.sh && pytest tests/test_a.py::test_x &&'));
  assert.match(run(['check', file]).stdout, /^ok/);
  git('rm', '-q', '-r', 'src/seed.sh', '工具', 'tests');
  git('commit', '-q', '-m', 'drop');
  git('checkout', '-q', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'main moved');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
  const { stdout } = run(['check', file], dir);
  for (const path of ['src/seed.sh', '工具/啟動.sh', 'tests/test_a.py']) assert.ok(stdout.includes(`${path} does not exist`), stdout);
});

test('check reports a deleted file whose name an ignored folder pattern also fits', (t) => {
  const { dir, write, git, run } = repo(t);
  write('.gitignore', 'build/\n');
  write('scripts/build', 'x');
  git('add', '-A');
  git('commit', '-q', '-m', 'build script');
  git('rm', '-q', 'scripts/build');
  git('commit', '-q', '-m', 'drop it');
  assert.match(run(['check', write(FILE, STEPS.replace('make &&', 'scripts/build &&'))]).stdout, /scripts\/build does not exist/);
  // A folder that was committed once and is ignored now is a build output.
  write('dist/app.js', 'x');
  git('add', '-A');
  git('commit', '-q', '-m', 'dist');
  git('rm', '-q', '-r', 'dist');
  write('.gitignore', 'build/\ndist/\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'ignore dist');
  assert.match(run(['check', write(FILE, STEPS.replace('make &&', 'rm -rf dist && node dist/app.js &&'))]).stdout, /^ok/);
});

test('check says when it could not see every deletion', (t) => {
  const { base, dir, write, git, run } = repo(t);
  git('commit', '-q', '--allow-empty', '-m', 'second');
  const text = STEPS.replace('make &&', './start.sh &&');
  assert.equal(run(['check', write(FILE, text)]).stdout, 'ok: every part is there, and no file it names was deleted from git\n');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${dir}`, join(base, 'shallow')]);
  assert.match(run(['check', join(dir, FILE)], join(base, 'shallow')).stdout, /^ok: .*\nnote: .*history/);
});

test('check does not report correct steps', (t) => {
  const { base, dir, write, git, run, worktree } = repo(t, { ignore: 'dist/\n' });
  write('packages/web/index.js', 'x');
  git('init', '-q', join(base, 'lib'));
  write('src/x.c', 'x', join(base, 'lib'));
  for (const args of [['add', '-A'], ['commit', '-q', '-m', 'lib']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: join(base, 'lib') });
  git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', join(base, 'lib'), 'vendor/lib');
  git('add', '-A');
  git('commit', '-q', '-m', 'web');
  const accept = (text, cwd = dir) => { const { status, stdout } = run(['check', write(FILE, text)], cwd); assert.equal(status, 0, stdout); };
  accept(STEPS.replace('Nothing stays running.', '`rm -r packages/web/dist dist/` removes the build.'));
  accept(STEPS.replace('make &&', './src/gen.sh /tmp/src/x https://a.b/src/y other/z src/main src/local.json && make &&'));
  accept(STEPS.replace('it prints `hello`', 'it prints `usage: app <input file>` and the TODO list shows `<button disabled>`'));
  accept(STEPS.replace('```bash\nmake', '- ```bash\nmake'));
  accept(STEPS.replace('`build/app --version`', '```build/app --version```'));
  accept(STEPS.replace('make &&', 'git submodule update --init && cat vendor/lib/src/x.c && make &&'), worktree());
});

test('the example in VERIFY-FORMAT.md passes the check', (t) => {
  const { write, run } = repo(t);
  const example = readFileSync(join(root, 'skills/prove/VERIFY-FORMAT.md'), 'utf8').match(/^````markdown\n([\s\S]*?)^````$/m)[1];
  const { status, stdout } = run(['check', write(FILE, example)]);
  assert.equal(status, 0, stdout);
});

test('bad usage exits 2', (t) => {
  const { base, run } = repo(t);
  for (const args of [[], ['check'], ['check', 'nope.md'], ['find', 'x'], ['other']]) assert.equal(run(args).status, 2, args.join(' '));
  assert.equal(run(['check', 'src']).status, 2);
  const outside = run(['find'], base);
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /not a git repository/);
});
