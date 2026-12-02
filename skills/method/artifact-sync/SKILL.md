---
name: artifact-sync
description: Fetch and store claude.ai artifacts (Designs and single pages) through the built-in Claude harness, then hand the result to the pack's task sync, which writes a project document and board proposals when the artifact bears on a meeting or the domain model.
disable-model-invocation: true
---

# /artifact-sync

`/skill:artifact-sync [--fetch <url>] [--list]`

Standalone skill for working with Claude artifacts. Can be called directly or from the pack's task sync skill (`choices.md` `sync:`, `workflow/SKILL.md` § 1c) when an artifact is referenced.

## Write boundary

Tracker writes follow the task sync contract (`workflow/SKILL.md` § 1c) and are limited to:
- A document in the project (when called from the task sync skill)
- Board proposals
- Design tasks: a Backlog task in the project, labelled `needs-design`, assigned to the user, for each open design question the artifact raises. Each one gets a board reminder, the same as the task sync skill does. Never a Selected or In Progress task.

Nothing else is written: no glossary, ADR, spec, milestone, or project edits, and no edits to an existing task. Fetching writes local files only, never claude.ai.

## Steps

1. **Fetch the artifact**
   - Run `node ~/.agents/skills/artifact-sync/fetch.mjs <url>`. It fetches one single-page claude.ai artifact (list, then read) through `claude -p` and prints the title, bytes and sha256.
   - Runs Claude Code headless with Opus at medium effort. The read-only guard is vendored at `guard/artifact-guard.mjs` (MIT, see `guard/LICENSE`) and stays on every run. Any permission denial aborts the run.
   - The pi-claude-artifacts package was removed: its runner passes `--no-session-persistence` (so no page is saved) and its parser expects a version that Claude Code 2.1.333 no longer returns. Do not reinstall it for fetching.
   - Access: a link works if the signed-in Claude account can see the artifact. The login lives in `~/.claude-artifacts` (`CLAUDE_CONFIG_DIR`); run `CLAUDE_CONFIG_DIR=~/.claude-artifacts claude` and `/login` to sign in.
   - Never open or execute the fetched HTML.

2. **Store locally**
   - `~/.local/share/artifact-sync/store/<sha256[0:12]>/` holds `index.html` and `manifest.json` (url, title, listing_version, bytes, sha256, fetched). An existing directory is skipped.
   - `~/.local/state/artifact-sync/processed.json` maps url to `{sha256, store}`, written after the store exists.

3. **Integrate with the task sync skill (when called from it)**
   - If the artifact is tied to a meeting, update that meeting's project document.
   - Generate board proposals for any domain model impact.

4. **Generate proposals and design tasks**
   - For each open design question the artifact raises, create one `needs-design` Backlog task in the project the artifact belongs to (the task sync skill's project, for example `Billing Q4 — Stable Payouts`). Search first by `fleet-key: artifact-<sha256>-<slug>` and update a match; never open a second.
   - Link each new task to its meeting or to the nearest existing design task with a comment on that task.
   - Follow the pack's board skill (`choices.md` `board:`) for any change that affects the domain model or the task tree.
   - Use `fleet-key: artifact-<sha256>` for deduplication of board items.

5. **Output**
   - Report what was fetched/stored.
   - List any board proposals created.

## Output (standalone run)

```
Artifacts: <n> processed
Stored: <path>
Board: <n> proposals
Actions: none
```

When called from the task sync skill, return structured data instead of printing.
