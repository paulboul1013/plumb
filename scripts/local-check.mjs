#!/usr/bin/env node
// Bash supplies the Git file list so this helper never needs to spawn a child.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, writeFileSync, renameSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isMain } from './entry.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const ttl = 15 * 60 * 1000;

export function checkKey(sha, runner, argv, files) {
  const h = createHash('sha256');
  const add = value => h.update(JSON.stringify(value)).update('\0');
  const env = Object.entries(process.env).filter(([key]) => key !== '_').sort();
  add(['v1', process.cwd(), sha, argv, env, process.version, process.platform, process.arch]);
  add([runner, hash(readFileSync(realpathSync(runner)))]);
  for (const path of files) {
    const stat = lstatSync(path);
    if (!stat.isFile()) throw Error('non-regular input');
    add([path, stat.mode, hash(readFileSync(path))]);
  }
  return h.digest('hex');
}

function readLog(dir, file) {
  if (basename(file) !== file || !file.endsWith('.log')) throw Error('invalid path');
  const path = join(dir, file);
  if (!lstatSync(path).isFile()) throw Error('invalid log');
  const data = readFileSync(path);
  if (!data.toString('utf8', 0, 2048).split('\n\n')[0].includes('\n# exit: 0\n')) throw Error('not a pass');
  return data;
}

export function lookup(dir, key, now = Date.now()) {
  const index = join(dir, '.local-' + key);
  if (!lstatSync(index).isFile()) throw Error('invalid index');
  const { file, digest, time } = JSON.parse(readFileSync(index, 'utf8'));
  if (!Number.isSafeInteger(time) || time > now || now - time >= ttl) throw Error('expired');
  if (hash(readLog(dir, file)) !== digest) throw Error('log changed');
  return join(dir, file);
}

if (isMain(import.meta.url)) {
  const [action, first, second, ...args] = process.argv.slice(2);
  try {
    if (action === 'key') {
      const files = readFileSync(0, 'utf8').split('\0');
      if (files.pop() !== '' || !files.length || files.some(p => !p || p.includes('\uFFFD'))) throw Error('incomplete inventory');
      console.log(checkKey(first, second, args, files));
    } else if (!/^[a-f0-9]{64}$/.test(second)) throw Error('invalid key');
    else if (action === 'lookup') console.log(lookup(first, second));
    else if (action === 'save') {
      const file = basename(args[0]);
      const index = join(first, '.local-' + second);
      const entry = { file, digest: hash(readLog(first, file)), time: Date.now() };
      const tmp = index + '.' + process.pid;
      writeFileSync(tmp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
      renameSync(tmp, index);
    } else throw Error('unknown action');
  } catch {
    // A cache miss or unreadable input can never establish a passing result.
    process.exitCode = 1;
  }
}
