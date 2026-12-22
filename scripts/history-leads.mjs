#!/usr/bin/env node
// Lists what a repo's own history says went wrong, for /plumb:retro: your recent fix and revert commits, the
// files fixed more than once, and what other people wrote on your pull requests. It only gathers. Which leads
// share a cause is for the reader to judge.
import { execFileSync } from 'node:child_process';
import { git, parseFlags } from './jsonl-log.mjs';

const USAGE = 'usage: history-leads.mjs [--days <n>] [<path to a repo>]    default: 90 days, the current repo';
const DAY_MS = 86400e3;
const FIX = /^((bug|hot)?fix(es|ed)?|revert)\b/i;
const TEST_FILE = /(^|\/)(tests?|specs?|__tests__)\/|[._-](test|spec)\.|(^|\/)test_/i;
const PULL_REQUESTS = `query($q: String!) { viewer { login } search(type: ISSUE, first: 50, query: $q) { issueCount nodes { ... on PullRequest {
  number title state url
  comments(last: 30) { nodes { author { login __typename } body } }
  reviews(last: 30) { nodes { author { login __typename } state body } }
  reviewThreads(last: 50) { nodes { path comments(first: 5) { nodes { author { login __typename } body } } } } } } } }`;

function usage(message) {
  console.error(`error: ${message}\n${USAGE}`);
  process.exit(2);
}

function brief(text, max) {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

function fixCommits(since) {
  const email = git(['config', 'user.email']);
  const log = git(['-c', 'core.quotePath=false', 'log', '--no-merges', `--since=${since.toISOString()}`, ...(email ? ['--fixed-strings', `--author=<${email}>`] : []),
    '--date=short', '--format=%x1e%h%x1f%ad%x1f%s%x1f%b%x1f', '--name-only']) ?? '';
  return log.split('\x1e').slice(1).map((entry) => {
    const [sha, date, subject, body, files] = entry.split('\x1f');
    return { sha, date, subject, why: body.trim().split(/\n\s*\n/)[0], files: files.split('\n').filter(Boolean) };
  }).filter((commit) => FIX.test(commit.subject));
}

function printCommits(commits, days) {
  console.log('## Your fix and revert commits\n');
  if (!commits.length) console.log(`none in the last ${days} days`);
  for (const { sha, date, subject, why, files } of commits) {
    console.log(`- ${sha} ${date} ${subject}`);
    if (why) console.log(`  ${brief(why, 300)}`);
    if (files.length) console.log(`  files: ${brief(files.join(', '), 200)}`);
  }
  const fixedIn = new Map();
  for (const { sha, files } of commits) for (const file of files) if (!TEST_FILE.test(file)) fixedIn.set(file, [...(fixedIn.get(file) ?? []), sha]);
  const repeated = [...fixedIn].filter(([, shas]) => shas.length > 1).sort((a, b) => b[1].length - a[1].length).slice(0, 15);
  if (repeated.length) console.log('\n## Files fixed more than once\n');
  for (const [file, shas] of repeated) console.log(`- ${file}: ${shas.length} (${shas.join(', ')})`);
}

function pullRequests(since) {
  if (!/github/i.test(git(['remote', '-v']) ?? '')) throw new Error('no GitHub remote');
  const gh = (...args) => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }));
  const { nameWithOwner, parent } = gh('repo', 'view', '--json', 'nameWithOwner,parent');
  const repos = [nameWithOwner, ...(parent ? [`${parent.owner.login}/${parent.name}`] : [])];
  const q = `${repos.map((repo) => `repo:${repo}`).join(' ')} is:pr author:@me updated:>=${since.toISOString().slice(0, 10)} sort:updated-desc`;
  const { viewer, search } = gh('api', 'graphql', '-f', `query=${PULL_REQUESTS}`, '-f', `q=${q}`).data;
  const theirs = ({ author, body }) => author?.login !== viewer.login && author?.__typename !== 'Bot' && body.trim();
  const from = ({ author }) => author?.login ?? 'unknown';
  const read = search.nodes.map((pr) => ({
    ...pr,
    notes: [
      ...pr.reviews.nodes.filter(theirs).map((r) => `${from(r)} (${r.state}): ${brief(r.body, 500)}`),
      ...pr.reviewThreads.nodes.flatMap((t) => t.comments.nodes.filter(theirs).map((c) => `${from(c)} on ${t.path}: ${brief(c.body, 500)}`)),
      ...pr.comments.nodes.filter(theirs).map((c) => `${from(c)}: ${brief(c.body, 500)}`),
    ],
  }));
  return { read, total: search.issueCount ?? read.length };
}

function printPullRequests(since, days) {
  console.log('\n## What others wrote on your pull requests\n');
  let found;
  try {
    found = pullRequests(since);
  } catch (error) {
    console.log(`not read: ${brief(error.stderr?.toString().trim() || error.message, 300)}`);
    return;
  }
  const commented = found.read.filter((pr) => pr.notes.length);
  if (found.total > found.read.length) console.log(`Read the latest ${found.read.length} of ${found.total} pull requests.\n`);
  if (!commented.length) console.log(`none in the last ${days} days`);
  for (const { url, state, title, notes } of commented) console.log(`- ${url} [${state}] ${title}\n${notes.map((note) => `  - ${note}`).join('\n')}`);
}

const { flags, positional } = parseFlags(process.argv.slice(2), { days: 'one' }, usage);
const days = Number(flags.days ?? 90);
if (!(days > 0)) usage(`bad --days "${flags.days}": a positive number`);
if (positional.length > 1) usage(`unexpected argument "${positional[1]}"`);
try {
  process.chdir(positional[0] ?? '.');
} catch {
  usage(`no such folder: ${positional[0]}`);
}
if (!git(['rev-parse', '--git-dir'])) usage(`not a git repo: ${process.cwd()}`);
const since = new Date(Date.now() - days * DAY_MS);
printCommits(fixCommits(since), days);
printPullRequests(since, days);
