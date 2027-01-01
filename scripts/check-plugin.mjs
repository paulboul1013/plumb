#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './entry.mjs';

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// Claude Code reads frontmatter as YAML, so CRLF lines and a quoted scalar ("true", 'help') mean what they mean there.
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return null;
  const unquote = (v) => v.trim().replace(/^(["'])(.*)\1$/, '$2');
  return Object.fromEntries(m[1].split(/\r?\n/).map((l) => l.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], unquote(x[2])]));
}

export function checkPlugin(root) {
  const errors = [];
  const rel = (p) => relative(root, p);
  const skillsDir = join(root, 'skills');
  const skills = new Map();

  for (const name of readdirSync(skillsDir)) {
    const file = join(skillsDir, name, 'SKILL.md');
    if (!existsSync(file)) { errors.push(`skills/${name}: missing SKILL.md`); continue; }
    const fm = frontmatter(readFileSync(file, 'utf8'));
    if (!fm) { errors.push(`${rel(file)}: missing frontmatter`); continue; }
    if (fm.name !== name) errors.push(`${rel(file)}: name "${fm.name}" does not match directory "${name}"`);
    if (!fm.description) errors.push(`${rel(file)}: missing description`);
    const userInvoked = fm['disable-model-invocation'] === 'true';
    skills.set(name, { userInvoked });

    const codexPolicy = join(skillsDir, name, 'agents', 'openai.yaml');
    const explicitOnly = existsSync(codexPolicy)
      && /^policy:[ \t]*\r?\n[ \t]+allow_implicit_invocation:[ \t]+false[ \t]*\r?$/m.test(readFileSync(codexPolicy, 'utf8'));
    if (userInvoked !== explicitOnly) {
      errors.push(`${rel(codexPolicy)}: Codex invocation policy must match disable-model-invocation in SKILL.md`);
    }
  }

  const markdown = [...walk(join(root, 'skills')), ...walk(join(root, 'agents')), ...walk(join(root, 'hooks')), join(root, 'README.md')]
    .filter((p) => p.endsWith('.md') && existsSync(p));

  // Only these files describe how the glossary is found; everything else says "the glossary".
  const glossaryFinders = new Set(['skills/plumb/SKILL.md', 'skills/domain/SKILL.md', 'skills/domain/GLOSSARY-FORMAT.md', 'skills/setup/SKILL.md', 'README.md']);

  for (const file of markdown) {
    const text = readFileSync(file, 'utf8');
    const prose = text.replace(/^```[\s\S]*?^```/gm, '');
    text.split('\n').forEach((line, i) => {
      for (const [, script] of line.matchAll(/\}\/(scripts\/[\w.-]+\.(?:mjs|sh))\b/g)) {
        if (!statSync(join(root, script), { throwIfNoEntry: false })?.isFile()) {
          errors.push(`${rel(file)}:${i + 1}: missing ${script}. Update the plugin command to an existing script.`);
        }
      }
      if (line.includes('—')) errors.push(`${rel(file)}:${i + 1}: long dash; rewrite the sentence with a period, comma, or colon`);
      if (/\.\.\.HEAD\b/.test(line) && !/review-diff|commits only|misses uncommitted/.test(line)) {
        errors.push(`${rel(file)}:${i + 1}: \`...HEAD\` diff misses uncommitted and untracked work; use \`node "\${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs" <ref>\``);
      }
      if (line.includes('GLOSSARY.md') && !glossaryFinders.has(rel(file))) {
        errors.push(`${rel(file)}:${i + 1}: hard-coded GLOSSARY.md; write "the glossary", which the plumb router resolves to the repo's real file (GLOSSARY.md, CONTEXT.md, ...)`);
      }
    });
    // A destination in angle brackets, as in `[x](<my notes.md>)`, may hold spaces; the brackets are not part of the path.
    for (const [, bracketed, bare] of prose.matchAll(/\]\((?:<([^>#]+)(?:#[^>]*)?>|([^)#\s]+)(?:#[^)]*)?)\)/g)) {
      const target = bracketed ?? bare;
      if (/^[a-z]+:/.test(target)) continue;
      if (!existsSync(resolve(dirname(file), target))) errors.push(`${rel(file)}: broken link ${target}`);
    }
    for (const [, slash, name] of text.matchAll(/`(\/?)(?:plumb:)?([a-z][a-z-]*)`/g)) {
      const skill = skills.get(name);
      if (!skill) continue;
      if (skill.userInvoked && !slash && !file.endsWith(join(name, 'SKILL.md'))) {
        errors.push(`${rel(file)}: \`${name}\` is user-invoked; refer to it as \`/plumb:${name}\` so the model suggests it instead of running it`);
      }
    }
  }

  const code = ['scripts', 'hooks'].map((d) => join(root, d)).filter(existsSync).flatMap(walk).filter((p) => p.endsWith('.mjs'));
  for (const file of code) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/import\.meta\.url\s*[!=]==?.*process\.argv\[1\]|process\.argv\[1\].*[!=]==?\s*import\.meta\.url/.test(line)) {
        errors.push(`${rel(file)}:${i + 1}: comparing import.meta.url with process.argv[1] misses a symlinked or spaced path; use \`isMain(import.meta.url)\` from scripts/entry.mjs`);
      }
      if (/import\.meta\.url\)\.pathname/.test(line)) {
        errors.push(`${rel(file)}:${i + 1}: a URL pathname keeps %20 for a space; use \`fileURLToPath\` from node:url`);
      }
    });
  }

  const router = readFileSync(join(skillsDir, 'plumb', 'SKILL.md'), 'utf8');
  const listed = new Set([...router.split('## Skills')[1].matchAll(/^- `\/?(?:plumb:)?([a-z-]+)`/gm)].map((m) => m[1]));
  for (const name of skills.keys()) {
    if (name !== 'plumb' && !listed.has(name)) errors.push(`skills/plumb/SKILL.md: router's Skills list does not mention "${name}"`);
  }
  for (const name of listed) if (!skills.has(name)) errors.push(`skills/plumb/SKILL.md: router lists "${name}" but no such skill exists`);

  const manifest = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
  for (const a of manifest.agents ?? []) if (!existsSync(join(root, a))) errors.push(`.claude-plugin/plugin.json: agent ${a} does not exist`);

  return errors;
}

// git runs .githooks/pre-push only in a clone that asks for it. An installed copy of the plugin has no .git.
export function pushGate(root) {
  if (!existsSync(join(root, '.git'))) return [];
  const hook = '.githooks/pre-push';
  const expected = join(root, hook);
  let active;
  try {
    active = execFileSync('git', ['rev-parse', '--git-path', 'hooks/pre-push'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trimEnd();
  } catch (error) {
    return [`Cannot locate the Git pre-push hook: ${error.stderr?.trim() || error.message}`];
  }
  const errors = [];
  if (resolve(root, active) !== expected) {
    errors.push(`${hook} is off in this clone (Git uses ${active}). Check for custom hooks before running git config core.hooksPath .githooks`);
  }
  if (!statSync(expected, { throwIfNoEntry: false })?.isFile()) {
    errors.push(`${hook} is missing or not a file. Check git status -- ${hook}`);
  } else {
    try {
      accessSync(expected, constants.X_OK);
    } catch {
      errors.push(`${hook} is not executable. Run chmod +x ${hook}`);
    }
  }
  return errors;
}

if (isMain(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const errors = [...checkPlugin(root), ...pushGate(root)];
  for (const e of errors) console.log(e);
  if (errors.length) process.exit(1);
  console.log('ok: plugin checks pass');
}
