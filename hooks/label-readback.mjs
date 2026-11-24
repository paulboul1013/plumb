#!/usr/bin/env node
// PostToolUse check: after a gh command asks for labels, read the labels back from GitHub.
// gh exits 0 and drops a label when the account lacks triage permission on the repo.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { commands, program } from './shell-commands.mjs';
import { isMain } from '../scripts/entry.mjs';

const LABEL_FLAGS = { create: ['--label', '-l'], edit: ['--add-label'] };
const REPO_FLAGS = ['--repo', '-R'];
const BOOLEAN_FLAGS = new Set(['--remove-milestone', '--web', '-w', '--draft', '-d', '--fill', '-f', '--fill-first', '--fill-verbose', '--no-maintainer-edit', '--dry-run', '--help', '-h']);
const URL_KIND = { issues: 'issue', pull: 'pr' };

function flagValue(args, k, names) {
  for (const name of names) {
    if (args[k] === name) return { value: args[k + 1], width: 2 };
    if (name.startsWith('--') && args[k].startsWith(`${name}=`)) return { value: args[k].slice(name.length + 1), width: 1 };
  }
  return null;
}

export function labelRequests(command, stdout) {
  const urls = { issue: [], pr: [] };
  for (const m of String(stdout).matchAll(/https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(issues|pull)\/\d+/g)) urls[URL_KIND[m[1]]].push(m[0]);
  const used = { issue: 0, pr: 0 };
  const out = [];
  for (const a of commands(String(command)).map(program)) {
    const [gh, kind, verb] = a;
    if (gh !== 'gh' || !['issue', 'pr'].includes(kind) || !['create', 'edit'].includes(verb)) continue;
    const args = a.slice(3);
    const labels = [];
    const targets = [];
    let repo = null;
    for (let k = 0; k < args.length;) {
      const label = flagValue(args, k, LABEL_FLAGS[verb]);
      const repoFlag = label ? null : flagValue(args, k, REPO_FLAGS);
      if (label) labels.push(...String(label.value ?? '').split(',').map((l) => l.trim()).filter(Boolean));
      if (repoFlag) repo = repoFlag.value ?? null;
      if (label || repoFlag) { k += label?.width ?? repoFlag.width; continue; }
      if (!args[k].startsWith('-')) targets.push(args[k]);
      k += args[k].startsWith('-') && !args[k].includes('=') && !BOOLEAN_FLAGS.has(args[k]) ? 2 : 1;
    }
    if (!labels.length) continue;
    if (verb === 'create') {
      const target = urls[kind][used[kind]++];
      if (target) out.push({ kind, target, repo, labels });
    } else {
      for (const target of targets) out.push({ kind, target, repo, labels });
    }
  }
  return out;
}

export function missingReason(requests, view) {
  const missing = [];
  const unread = [];
  for (const request of requests) {
    let actual;
    try { actual = view(request).map((l) => l.toLowerCase()); } catch { unread.push(request); continue; }
    const absent = request.labels.filter((l) => !actual.includes(l.toLowerCase()));
    if (absent.length) missing.push(`${request.target}: ${absent.join(', ')}`);
  }
  const parts = [];
  if (missing.length) {
    parts.push(`These labels were not applied: ${missing.join('; ')}. gh does not fail when the account lacks triage permission on the repo, it drops the label. Do not tell the user they were added. Ask a maintainer to add them in a comment instead.`);
  }
  if (unread.length) {
    const reads = unread.map(({ kind, target }) => `\`gh ${kind} view ${target} --json labels\``).join(', ');
    parts.push(`The labels could not be read back for ${unread.map((r) => r.target).join(', ')}. Read them with ${reads} before you claim them.`);
  }
  return parts.length ? parts.join(' ') : null;
}

// A bare issue number resolves against the repo of the directory gh runs in, so read back from the session's cwd.
function ghView({ kind, target, repo, cwd }) {
  const args = [kind, 'view', target, ...(repo ? ['--repo', repo] : []), '--json', 'labels', '-q', '.labels[].name'];
  return execFileSync('gh', args, { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}) })
    .split('\n').map((l) => l.trim()).filter(Boolean);
}

function toolStdout(response) {
  if (typeof response === 'string') return response;
  return response?.stdout ?? response?.output ?? '';
}

export function readbackReason(input, view = ghView) {
  if (input?.tool_name !== 'Bash') return null;
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : null;
  const requests = labelRequests(input.tool_input?.command ?? '', toolStdout(input.tool_response))
    .map((request) => ({ ...request, cwd }));
  return requests.length ? missingReason(requests, view) : null;
}

if (isMain(import.meta.url)) {
  if (process.env.PLUMB_HOOK === 'off') process.exit(0);
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const reason = readbackReason(input);
  if (reason) process.stdout.write(JSON.stringify({ decision: 'block', reason }) + '\n');
}
