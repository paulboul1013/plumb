# The steps file

`docs/agents/verify.md` tells the next session how to verify this project on its real surface. It holds commands that ran here, so nobody works them out again.

## Rules

- Write only what ran in this session. Leave out a feature you did not drive.
- Keep the five `##` headings and the three labels in English, since the check reads them. Write the rest in the language of the project's own docs.
- Make every command literal: real paths, real input, real names. Someone pastes it and it runs from the repo root.
- **Launch** starts from a clean checkout and ends in a usable state, with builds and seed data included. Say how to tell it is ready.
- **Check the instance** is a read-only check that you are driving your own build and not an older one. A version or commit alone does not show that, since a build from before your uncommitted edits reports the same commit. Compare the build's time with the sources too. For a server, Launch first makes sure its port is free, since an older server that holds the port answers in its place.
- **Features** has one `###` entry for each thing a user can do. `Run:` drives it the way a user does. `Passes when:` names what a user would see, and an exit code alone is not enough. `Proven:` is the date of the run that proved these exact steps and the commit checked out then, with `plus uncommitted edits` after it when there were some. Change it only when the steps change.
- **Evidence** says what to save and where. It goes in `.plumb/<slug>/evidence/`, where `<slug>` names the change being proved.
- **Clean up** stops only what Launch and Run started, and keeps the evidence. Write "Nothing stays running." when that is so.
- Add a line starting with `Watch out:` under a feature for a trap that cost you time.
- Each command may run in a new shell, so a variable set in one is gone in the next. Write scratch files to `.plumb/scratch/verify/`, which is separate for each worktree and never holds evidence, and let Launch create it.
- Keep the user's own state out of it. When the app keeps a history, a profile, or data in the home directory, point it at that scratch folder instead.
- Put a check command in `docs/agents/plumb.md`, not here.

## Example

````markdown
# How to verify notes

## Launch

```bash
if curl -s localhost:4173/health; then echo "an older server holds port 4173"; exit 1; fi
npm ci && npm run build
mkdir -p .plumb/scratch/verify/data
NOTES_DIR=.plumb/scratch/verify/data node dist/server.js --port 4173 > .plumb/scratch/verify/server.log 2>&1 &
echo $! > .plumb/scratch/verify/pid
```

Ready when `curl -s localhost:4173/health` prints `ok`.

## Check the instance

```bash
curl -s localhost:4173/version && git rev-parse --short HEAD
find src -newer dist/server.js
```

The two commits are the same, and `find` prints nothing, so no source is newer than the build.

## Features

### Save a note

Run:

```bash
curl -s -X POST localhost:4173/notes -d 'title=Release checklist'
curl -s localhost:4173/notes
```

Passes when: the second command lists `Release checklist`, read back from the server and not from the first reply.
Proven: 2026-12-22 at 1a2b3c4
Watch out: titles are trimmed, so compare the saved title and not the one you sent.

## Evidence

Run each command through plumb's `record.mjs <slug> <name> -- <command>`, which saves its output in `.plumb/<slug>/evidence/`. Save screenshots there too.

## Clean up

```bash
kill $(cat .plumb/scratch/verify/pid)
rm -r .plumb/scratch/verify
```

This stops the server that Launch started and removes its data. The evidence stays.
````
