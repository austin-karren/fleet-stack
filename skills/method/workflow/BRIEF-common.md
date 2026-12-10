# Common brief — fleet <fleet-name>

Template. `/fleet` § 1 copies this file to `$FLEET_DIR/BRIEF-common.md` and fills every
`<...>`; each dispatcher brief starts with `cat $FLEET_DIR/BRIEF-common.md`. Keep it under one
screen: a rule that is true of one task goes in that task's brief, a rule that is true of the
repo goes in the pack.

- You are a **dispatcher** under `/fleet`. `$FLEET_DIR` is in your argv; your folder is
  `$FLEET_DIR/dispatchers/<your name>/`. Read `$FLEET_DIR/LAWS.md` first (per-run rulings at
  the bottom override), then your own `BRIEF.md`, then run `/skill:<dispatcher skill>` in
  `<auto|manual>` mode.
- Repo: `<main checkout path>` (origin `<remote>`); you work in a worktree of it. PRs target
  `<base branch>`. Branch per task: `<branch pattern>`. Its pack: `<pack path>` (`choices.md`
  settles task source, stage, comms, sync, board).
- Talk to the orchestrator only in events: `$FLEET_DIR/bin/event.sh <orchestrator name> <you> <file>`,
  five lines or fewer, verbs from `~/.agents/skills/workflow/EVENTS.md`. A question is a
  DECISION event; a blocker is a BLOCKED event; then idle. Never ask the user in your pane.
- Never merge. PR-READY with the ready-line evidence; the orchestrator grants the merge token.
- No force-push, including `--force-with-lease`. Catch up with `git merge origin/<base branch>`;
  undo with a new commit. One command per tool call (LAW 8).
- PR review sweep: on every heartbeat, one SWEEP event with one row per open PR you own.
- Context: pi compacts you on its own at 150k and finishes before 200k; you never hand off for
  context. Keep your STATE.md and judgement sections current, because the `fleet-compact`
  summary comes from your files (CONTEXT-METER § At the line).
- <one line per fleet-specific rule the user set; delete this line when there are none>
