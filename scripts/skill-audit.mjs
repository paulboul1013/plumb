#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './entry.mjs';

// Only the entry points are loaded on invocation. Keep references and examples
// out of the duplicate report. Repetition is a review lead, never an auto-edit.
export function audit(root) {
  const seen = new Map();
  const files = [];
  for (const dir of readdirSync(join(root, 'skills'), { withFileTypes: true })) {
    if (!dir.isDirectory() && !dir.isSymbolicLink()) continue;
    const path = join('skills', dir.name, 'SKILL.md');
    const text = readFileSync(join(root, path), 'utf8');
    files.push({ path, bytes: Buffer.byteLength(text) });
    const body = text.replace(/^---\r?\n[\s\S]*?^---\r?$/m, '')
      .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*\r?$/gm, '\n\n');
    for (const block of body.split(/\r?\n\s*\r?\n/)) {
      const paragraph = block.trim().replace(/\s+/g, ' ');
      if (!paragraph || /^[#|]/.test(paragraph)) continue;
      if (!seen.has(paragraph)) seen.set(paragraph, new Set());
      seen.get(paragraph).add(path);
    }
  }
  const repeated = [...seen].filter(([, paths]) => paths.size > 1)
    .map(([paragraph, paths]) => ({ paragraph, paths: [...paths].sort() }));
  files.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return { totalBytes: files.reduce((n, f) => n + f.bytes, 0), files, repeated };
}

if (isMain(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  console.log(JSON.stringify(audit(root), null, 2));
}
