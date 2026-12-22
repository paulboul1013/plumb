#!/usr/bin/env node
// Stop gate for one mistake: a plumb task ends at Standard or Strict and no reviewer ever saw its edits.
// It asks once per session, and only when the router was loaded, no review ran, the last classification
// is not one that skips review, and a file changed since the session started is still uncommitted.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMain } from '../scripts/entry.mjs';

const MARK = 'plumb review gate:';
const LANES_WITHOUT_REVIEW = ['investigate', 'prototype', 'direct'];

// Read one dial of a classification line such as `lane: Bug · rigor: Light (S) → Standard (M)`. The end of an
// arrow chain is the call in force. A later mention on the line is prose about an older one.
const dial = (name, values) => {
  const value = `(?:${values.join('|')})\\b`;
  const pattern = new RegExp(`\\b${name}\\b[\\s:：]{1,4}(${value}(?:\\s*(?:→|⇒|[-=]>)\\s*${value})*)`, 'i');
  return (line) => line.replace(/[(（][^)）]*[)）]|[*`]/g, '').match(pattern)?.[1].split(/\W+/).at(-1).toLowerCase() ?? null;
};
const laneOf = dial('lane', ['investigate', 'prototype', 'direct', 'bug', 'refactor', 'feature', 'epic']);
const rigorOf = dial('rigor', ['light', 'standard', 'strict']);

// What a Claude Code transcript says about the session, up to and including its last message.
export function readSession(transcript, lastMessage = '') {
  const session = { start: null, router: false, reviewed: false, asked: false, lane: null, rigor: null };
  const classify = (text) => {
    // The router's line names both dials. A line with only a rigor is prose, often about an older call.
    for (const line of text.split('\n')) {
      const rigor = rigorOf(line);
      if (rigor && /\blane\b[*`]*\s*[:：]/i.test(line)) Object.assign(session, { lane: laneOf(line), rigor });
    }
  };
  for (const line of transcript.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    session.start ??= event.timestamp ? Date.parse(event.timestamp) : null;
    const { role, content } = event.message ?? {};
    if (event.isSidechain || !content) continue;
    for (const part of typeof content === 'string' ? [{ type: 'text', text: content }] : content) {
      if (part.type === 'tool_use') {
        const input = part.input ?? {};
        if (part.name === 'Skill' && input.skill === 'plumb:plumb') session.router = true;
        if (part.name === 'Skill' && input.skill === 'plumb:review') session.reviewed = true;
        // A generic agent takes the role by reading its file. A builder's brief may only mention the reviewer.
        const agent = input.subagent_type ?? '';
        if (/plumb-reviewer$/.test(agent)) session.reviewed = true;
        if (!/plumb-builder$/.test(agent) && /agents\/plumb-reviewer\.md/.test(input.prompt ?? '')) session.reviewed = true;
      } else if (part.type === 'text' && role === 'assistant') {
        classify(part.text);
      } else if (part.type === 'text' && role === 'user') {
        const command = part.text.match(/<command-name>\/plumb:(plumb|review)<\/command-name>/)?.[1];
        if (command === 'plumb') session.router = true;
        if (command === 'review') session.reviewed = true;
        if (part.text.startsWith('Stop hook feedback:') && part.text.includes(MARK)) session.asked = true;
      }
    }
  }
  classify(lastMessage);
  return session;
}

export function reviewIsMissing(session) {
  return session.router && !session.reviewed && !session.asked && session.rigor !== 'light' && !LANES_WITHOUT_REVIEW.includes(session.lane);
}

// When a path last changed. The change time also moves on a rename, which keeps the modification time.
// A deleted file has no times, but deleting it moved those of the nearest folder that is left. So a file deleted
// or moved away before the session can count when the session then adds to that folder. The gate asks only once.
function changedAt(path) {
  try {
    return lstatSync(path).ctimeMs;
  } catch {
    return dirname(path) === path ? 0 : changedAt(dirname(path));
  }
}

// Uncommitted paths that changed since `start`, which leaves out edits the user already had.
function changedSince(cwd, start) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
  const top = git('rev-parse', '--show-toplevel').trim();
  const fields = git('status', '--porcelain=v1', '-z', '--untracked-files=all').split('\0');
  const paths = [];
  for (let k = 0; k < fields.length; k++) {
    if (!fields[k]) continue;
    const path = fields[k].slice(3);
    // Moving a folder leaves the times of its files alone, so a rename also counts by the path it left.
    const origin = /^[RC]/.test(fields[k]) ? fields[++k] : path;
    // Only a nested repository, such as a builder's worktree, ends in a slash. Its work belongs to that repository.
    if (path.endsWith('/')) continue;
    if (Math.max(changedAt(join(top, path)), changedAt(join(top, origin))) >= start) paths.push(path);
  }
  return paths;
}

function blockReason(input) {
  const session = readSession(readFileSync(input.transcript_path, 'utf8'), input.last_assistant_message);
  if (!reviewIsMissing(session) || session.start === null) return null;
  const paths = changedSince(input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd(), session.start);
  if (!paths.length) return null;
  const shown = paths.slice(0, 10).join(', ') + (paths.length > 10 ? ` and ${paths.length - 10} more` : '');
  return `${MARK} this session loaded the plumb router and changed ${shown}, but no plumb-reviewer ran ` +
    `and ${session.rigor ? `the rigor is ${session.rigor}` : 'no rigor was printed'}. ` +
    'At Standard and Strict the review step always runs, so run the plumb:review skill now, fix its findings, and prove again. ' +
    'If review is not due (Light rigor, a task that is not a plumb lane, or work that is not finished yet), say why in one line and stop. ' +
    'This gate asks once per session.';
}

if (isMain(import.meta.url)) {
  if (process.env.PLUMB_HOOK === 'off') process.exit(0);
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const reason = input.stop_hook_active === true ? null : blockReason(input);
    if (reason) process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`);
  } catch {
    // A broken gate must never trap the session.
  }
}
