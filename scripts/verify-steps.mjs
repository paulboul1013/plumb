#!/usr/bin/env node
// Finds a project's saved verification steps (how to launch, check, drive, and clean up the real app), and
// checks that a steps file has every part and names no file that was deleted from git.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FILE = 'docs/agents/verify.md';
const SECTIONS = ['Launch', 'Check the instance', 'Features', 'Evidence', 'Clean up'];
const USAGE = 'usage: verify-steps.mjs find           (print where this project keeps its steps)\n       verify-steps.mjs check <file>   (check a steps file against this checkout)';

function usage(message) {
  console.error(`error: ${message}\n${USAGE}`);
  process.exit(2);
}

function git(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28, timeout: 30_000 }).trim();
  } catch {
    return null;
  }
}

const isIgnored = (path, cwd) => spawnSync('git', ['check-ignore', '-q', '--', path], { cwd }).status === 0;

// A linked worktree has no ignored files, so what the project keeps out of git is only in the main checkout.
function mainCheckout(top) {
  const first = git(['worktree', 'list', '--porcelain'], top)?.match(/^worktree (.*)$/m)?.[1];
  return (first && existsSync(first) && git(['rev-parse', '--show-toplevel'], first)) || top;
}

function verifySkills(roots) {
  const seen = new Set();
  return roots.flatMap((root) => ['.claude/skills', '.agents/skills'].flatMap((dir) => {
    if (!existsSync(join(root, dir))) return [];
    return readdirSync(join(root, dir)).filter((name) => /verif/i.test(name)).flatMap((name) => {
      const path = join(root, dir, name, 'SKILL.md');
      // The same skill in both checkouts is one skill, and so is a link from one host's folder to the other's.
      if (!existsSync(path) || seen.has(name) || seen.has(realpathSync(path))) return [];
      seen.add(name).add(realpathSync(path));
      return [path];
    });
  }));
}

function find(top) {
  const roots = [...new Set([top, mainCheckout(top)])];
  const steps = roots.map((root) => join(root, FILE)).find(existsSync);
  const skills = verifySkills(roots).map((path) => `skill: ${path}`);
  if (steps) return [`steps: ${steps}`, ...skills].join('\n');
  const declined = git(['config', '--get', 'plumb.verifySteps'], top) === 'no';
  const place = join(isIgnored(FILE, top) ? roots.at(-1) : top, FILE);
  return [...skills, declined ? 'none saved, and the user does not want steps saved for this project' : `none saved, save new steps in: ${place}`].join('\n');
}

// Each line with whether it is inside a fenced block, so a "#" comment in a command is not read as a heading.
function readLines(text) {
  let fence = null;
  return text.split(/\r?\n/).map((line, index) => {
    // A block can open on a list line, and backticks after the mark make it a code span on one line.
    const mark = line.match(fence === null ? /^\s*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?=[^`]*$)|~{3,})/ : /^\s*(`{3,}|~{3,})\s*$/);
    const entry = { line, number: index + 1, code: fence !== null, fence: false };
    if (mark && fence === null) return fence = mark[1], { ...entry, fence: true };
    if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) return fence = null, { ...entry, code: false, fence: true };
    return entry;
  });
}

function split(lines, prefix) {
  const parts = [];
  for (const entry of lines) {
    if (!entry.code && entry.line.startsWith(prefix)) parts.push({ title: entry.line.slice(prefix.length).trim(), lines: [] });
    else parts.at(-1)?.lines.push(entry);
  }
  return parts;
}

const hasText = (lines) => lines.some((entry) => !entry.fence && entry.line.trim());
const codeIn = ({ line, code, fence }) => (fence ? [] : code ? [line] : [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]));

function checkFeature({ title, lines }) {
  const labels = ['Run:', 'Passes when:', 'Proven:'];
  const value = (label) => {
    const start = lines.findIndex((entry) => !entry.code && entry.line.startsWith(label));
    if (start < 0) return null;
    const length = lines.slice(start + 1).findIndex((entry) => !entry.code && labels.some((other) => entry.line.startsWith(other)));
    const rest = lines.slice(start + 1, length < 0 ? undefined : start + 1 + length);
    const first = lines[start].line.slice(label.length).trim();
    return first || hasText(rest) ? first || 'text' : null;
  };
  return [
    ...(value('Run:') ? [] : [`"${title}" has no "Run:"`]),
    ...(value('Passes when:') ? [] : [`"${title}" has no "Passes when:"`]),
    ...(/^\d{4}-\d\d-\d\d at [0-9a-f]{7,40}\b/.test(value('Proven:') ?? '') ? [] : [`"${title}" has no "Proven: YYYY-MM-DD at <commit>"`]),
  ];
}

// Only a file that git tracks or once tracked is known to belong here. Any other name that is not on disk may be a
// program, a build output, or a file the step creates, so it is left alone.
function deletedFiles(lines, top) {
  const tracked = (git(['ls-files', '-z'], top) ?? '').split('\0').filter(Boolean);
  const holds = (files, path) => files.some((file) => `${file}/`.startsWith(`${path}/`));
  const absent = new Map();
  let folders = [''];
  for (const entry of lines) {
    if (!entry.code) folders = [''];
    const words = codeIn(entry).flatMap((code) => code.split(/[\s"'`;|&()<>=,]+/));
    for (const [index, word] of words.entries()) {
      const path = word.replace(/^\.\//, '').replace(/::.*$|(:\d+)+$|[.:]$|\/$/g, '');
      if (words[index - 1] === 'cd') folders.push(join(folders.at(-1), path));
      if (!/[./]/.test(word) || !/^[\p{L}\p{N}_@+.-]+(\/[\p{L}\p{N}_@+.-]+)*$/u.test(path) || /^[\d.]*$/.test(path)) continue;
      // git tracks a submodule as one entry, so what lies under that entry is the submodule's own.
      if (tracked.some((file) => path.startsWith(`${file}/`))) continue;
      if (!absent.has(path) && !folders.some((folder) => existsSync(join(top, folder, path)))) absent.set(path, entry.number);
    }
  }
  const unsure = [...absent.keys()].filter((path) => !holds(tracked, path));
  const log = unsure.length ? git(['--literal-pathspecs', 'log', '--full-history', '--format=', '--name-only', '--no-renames', '--diff-filter=D', '-z', '--', ...unsure], top) : '';
  const deleted = (log ?? '').split('\0').map((path) => path.trim()).filter(Boolean);
  // A folder that was committed once and is ignored now is a build output. Its pattern, such as "dist/", needs the slash.
  const isGone = (path) => holds(tracked, path) || (holds(deleted, path) && !isIgnored(deleted.includes(path) ? path : `${path}/`, top));
  return {
    problems: [...absent].filter(([path]) => isGone(path)).map(([path, number]) => `line ${number}: ${path} does not exist in ${top}`),
    partial: unsure.length > 0 && (log === null || git(['rev-parse', '--is-shallow-repository'], top) === 'true'),
  };
}

function check(text, top) {
  const lines = readLines(text);
  const sections = split(lines, '## ');
  const problems = [];
  for (const name of SECTIONS) {
    const section = sections.find((part) => part.title === name);
    if (!section) problems.push(`no "## ${name}" section`);
    else if (!hasText(section.lines)) problems.push(`"## ${name}" is empty`);
    else if (['Launch', 'Check the instance'].includes(name) && !section.lines.some((entry) => codeIn(entry).some((code) => code.trim()))) problems.push(`"## ${name}" has no command`);
    else if (name === 'Features') {
      const features = split(section.lines, '### ');
      problems.push(...(features.length ? features.flatMap(checkFeature) : ['"## Features" lists no feature']));
    }
  }
  const files = deletedFiles(lines, top);
  return { problems: [...problems, ...files.problems], partial: files.partial };
}

const [mode, file, ...extra] = process.argv.slice(2);
if (!['find', 'check'].includes(mode)) usage(mode ? `unknown command ${mode}` : 'missing command');
if (extra.length || (mode === 'find' && file)) usage('too many arguments');
if (mode === 'check' && !file) usage('missing file');
const inside = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
if (inside.status !== 0) usage(inside.stderr?.trim() || `git did not run: ${inside.error?.message}`);
const top = inside.stdout.trim();

if (mode === 'find') {
  console.log(find(top));
} else {
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) usage(`not a file: ${resolve(file)}`);
  const { problems, partial } = check(readFileSync(file, 'utf8'), top);
  if (problems.length) {
    console.log(problems.join('\n'));
    process.exit(1);
  }
  console.log('ok: every part is there, and no file it names was deleted from git');
  if (partial) console.log('note: this clone\'s history is cut short or could not be read, so an older deletion may be missed');
}
