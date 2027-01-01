#!/usr/bin/env node
// Create a fresh offline project. The answer key stays outside the model's cwd.
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMain } from '../scripts/entry.mjs';

const samples = JSON.parse(readFileSync(new URL('./work-samples.json', import.meta.url), 'utf8'));

export function createSample(skill) {
  if (!Object.hasOwn(samples, skill)) throw Error('Choose align, diagnose, prove or retro');
  const sample = samples[skill];
  const cwd = mkdtempSync(join(tmpdir(), 'plumb-sample-'));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Lab');
  git('config', 'user.email', 'lab@example.invalid');
  const put = (file, text) => writeFileSync(join(cwd, file), text + '\n');
  put('.gitignore', '.lab/\n.plumb/');
  mkdirSync(join(cwd, '.lab'));
  const scripts = new URL('../scripts/', import.meta.url);
  for (const file of readdirSync(scripts).filter(name => name.endsWith('.mjs') || name === 'record.sh')) {
    cpSync(new URL(file, scripts), join(cwd, '.lab/scripts', file));
  }
  cpSync(new URL('../skills/plumb/', import.meta.url), join(cwd, '.lab/skills/plumb'), { recursive: true });
  put('.lab/failures.jsonl', '');
  put('.lab/reviews.jsonl', '');
  for (const { files, message } of sample.history) {
    for (const [path, text] of Object.entries(files)) put(path, text);
    git('add', '.');
    git('commit', '-qm', message);
  }
  return { cwd, task: sample.task };
}

if (isMain(import.meta.url)) {
  try {
    console.log(JSON.stringify(createSample(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
