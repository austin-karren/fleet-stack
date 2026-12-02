---
name: evidence-checks
description: Rules for claiming something is absent — a test did not run, a port is closed, a grep found nothing, a diff is empty. Use before you report or act on any negative result, or when you build a probe or control.
---

# Evidence checks

A negative is evidence only once the same instrument has shown it can find a presence.

## Rules

1. **Name the instrument** in every absence claim: which probe, ref, tree and command.
2. **Run a control** on the same tree with the same tool. It must:
   - return something; a zero-returning control proves nothing.
   - have the same shape as the check (the same pathspec, flags and format).
   - fail differently from the check (not under the same symlink, matcher or port).
3. **Pick the control term by reading the file**, not from memory. If the control returns zero, suspect the control first.
4. **Label controls inline** when you report them ("CONTROL, expect DIFFER"). In a transcript a control and a result look the same.
5. **Prefer a presence**, such as identical blob shas from `git rev-parse <ref>:<path>`, over a zero count.
6. **Say what a false negative would look like.** If you cannot tell it from a true one, report a silence, not a clearance.

## Instruments that lie here

- `git diff A..B` (two dots) invents overlap. Use three dots for diffs. Two dots stay correct for `git log`.
- Fetched SSR HTML holds a non-text byte, so plain grep counts 0. Use `grep -a` / `rg -a`.
- `ps` comm for node is `MainThread`. Match on argv, and list the values present before you match against an assumed format.
- `curl` exit 000 means timeout or refused. One 000 is a prompt to look again.
- Name the window on an intersection claim: narrow (merge-base, for drift) or wide (from the fork, for attribution).
