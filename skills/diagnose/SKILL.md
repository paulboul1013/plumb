---
name: diagnose
description: Diagnose a hard bug or performance regression by first building one command that goes red on the exact symptom, then minimising, ranking falsifiable hypotheses, and instrumenting until one survives. Use when something is broken, throwing, flaky, or slow, or the user says debug or diagnose.
---

# Diagnose

Read the glossary and the ADRs in the area. Redact every secret in what you show. Write `<REDACTED>` in its place.

## 1. Build the feedback loop

Try in order:

1. A failing test at the seam that reaches the bug.
2. A curl or HTTP script against a running dev server.
3. A CLI run with a fixture input, diffed against a known-good output.
4. A headless browser script that drives the UI and asserts on the DOM, console, or network.
5. A captured request, payload, or event log replayed through the code path.
6. A throwaway harness around the smallest subset of the system.
7. A property or fuzz loop for "sometimes wrong" bugs.
8. A `git bisect run` harness when the bug appeared between two known states.
9. A differential run of the same input through old and new versions.

For comparisons, seed independent failures for each output (wrong total, reordered items with unchanged total). Require detection of each and refusal or inconclusive results for unreadable or missing inputs. Keep and rerun controls. Verify mutations against pristine copies with `diff` before trusting failures. Pair the failing input with a nearby passing control and isolate the differing condition before naming the cause.

Reproduce on the user's surface, following saved launch steps in `prove`. Show one fast, deterministic, unattended command asserting the exact symptom. For flakes, raise reproduction frequency with repetition, load or tighter timing. If blocked, stop before hypotheses, report attempts and request only missing access, artifacts or instrumentation permission.

## 2. Reproduce and minimise

Confirm the loop shows the user's failure, not a nearby one. Then cut inputs, steps, and config one at a time, re-running after each cut, until every remaining piece is load-bearing.

## 3. Hypothesise

Rank three to five falsifiable hypotheses. Predict which intervention eliminates each symptom. For restart-only failures prioritize stale config, caches, locks or serialized state. Show the list to the user if present and continue.

## 4. Instrument and cut

Test the hypothesis that splits the remaining space most. Change one variable at a time. Prefer a debugger, then targeted logs at the boundaries that tell hypotheses apart. Tag every debug log with one prefix, such as `[DEBUG-a4f2]`. For performance, measure a baseline first, then bisect. When evidence refutes a hypothesis, revert what it motivated.

After two failed fixes sharing an assumption, stop. State it and design a falsifying observation. Compare failure distribution across inputs, hosts, users and timings. If refuted, find the unexplained common factor. If confirmed, trace the deeper cause. Fix the cause rather than cleaning up consequences.

## 5. Hand back

Give the Bug lane the loop, minimal repro, supported cause, affected sites and regression seam (or why none exists). For hard-won evidence suggest a cheap early signal such as a metric or assertion.

Before declaring done, remove every tagged log (`grep` the prefix) and delete or clearly mark the throwaway harnesses.
