---
name: research
description: Investigate a question against high-trust primary sources and capture the findings as an ephemeral Markdown note. Use when the user wants research — "research", "I want research", "research this", "look into", "investigate", "find out how X works", "what does the source say about" — or wants docs or API facts gathered, or reading legwork delegated to a lane you do not wait for.
---

The research runs in **its own lane, never in the caller's session** (how to start one: workflow GLOSSARY § Lane), so the caller keeps working while the lane reads. Under a fleet the lane is a temporary sibling tab of the caller's space, spawned with the worker shape in [`workflow/SPAWN.md`](../workflow/SPAWN.md) as a reader, on the Worker model when the core pack names one; standalone on pi it is a sibling hc tab, or a `pi -p --model <m> @<brief file> > <out file>` run in a new terminal with the brief passed as a file. The lane starts with its own context; the caller does not wait on it.

The lane's job:

1. Investigate the question against **primary sources** (official docs, source code, specs, first-party APIs), not a secondary write-up of them. Follow every claim back to the source that owns it.
2. Write the findings to a single Markdown file, citing each claim's source.
3. The note is **ephemeral by default**: write it to a temp folder on the OS (`$TMPDIR`, else `/tmp`), in a `fleet-research/` subfolder as `<date>-<topic>.md`, never into the repo (the temp note is lost at reboot). Only when a finding must outlive the caller's session does it become durable, and then as a task in the pack's task source (`choices.md` `tasks:`), filed by the caller from the note's `## Tasks to file` section, not as a committed doc. One exception: a wayfinder research ticket keeps its findings on its branch, per that skill.
4. Report back: under a fleet, `DONE <topic> <temp path>` through `event.sh`; standalone, one line naming the temp path. The caller continues from that.
