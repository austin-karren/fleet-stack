---
name: fleet-handoff
description: A fleet lane hands itself off to a fresh successor when it crosses the context line a second time or the sweep tells it to. Writes its judgement, records HANDOFF.md, respawns itself from its hc record, and stops. Use when you are a fleet lane told to hand off.
---

# fleet-handoff

You are a fleet lane (a dispatcher or a worker) at your context limit. Compaction already ran
once at a boundary; a second crossing is a handoff, not a second compaction (CONTEXT-METER.md:
pi's summaries are iterative and drift, pi `docs/compaction.md` § "repeated compactions"). You
hand yourself off: write what a successor cannot reconstruct, record it, and respawn a fresh
session on your own terminal. Then stop.

Your name is your hc terminal name; everything resolves from it.

## Steps

1. **Rewrite STATE.md first.** It is the present picture and the successor's main source. Make
   sure it is current: your branch and head, the queue remaining, tokens held, your worker
   roster, your last event sent and its ack. Then read `~/.agents/skills/handoff/SKILL.md` and
   follow its rules for what to include and what to reference instead of repeating. That skill
   is marked `disable-model-invocation`, which hides it from automatic selection but does not
   stop you reading it.

2. **Write the three judgement sections** to a scratch file (`$TMPDIR`, else `/tmp`), the
   sections `handoff.sh` requires, each with body text:
   - `## In progress` — what you were doing this moment, mid-edit or mid-review, that STATE.md's
     snapshot does not already say. Reference files by path; do not paste what is on disk.
   - `## Next` — the exact next action a successor takes, concrete enough to run without
     re-deriving it.
   - `## Risks` — what will bite the successor: a half-applied change, a flaky probe, a decision
     still open, a token you hold that others wait on.
   Do not duplicate specs, plans, the brief, commits or diffs; reference them by path or URL.

3. **Record and announce the handoff.** Run
   `$FLEET_DIR/bin/handoff.sh <you> <judgement-file>`. It gathers the facts (git, roster row,
   log tail, unread inbox), writes `<your folder>/HANDOFF.md`, and emits the HANDOFF event to
   your parent. If a judgement section is missing or empty it exits 2 and writes nothing — fix
   the section and rerun.

4. **Respawn yourself.** Run `$FLEET_DIR/bin/respawn.sh <you>`. It returns at once and runs the
   succession in a detached process (it must: killing your own terminal would otherwise abort
   the tool call running the script before the successor starts). The detached part kills your
   old terminal and starts a fresh pi under the same name, labels, cwd and argv (no `--session`),
   waits for it to be idle, renames the space and tab when you are a dispatcher, and prompts the
   successor to read your folder and continue; its progress is logged to the path respawn.sh
   prints. It refuses (exit 1) if HANDOFF.md is older than STATE.md, so step 3 must have
   succeeded. Preview with `$FLEET_DIR/bin/respawn.sh <you> --dry-run` if unsure.

5. **Stop.** The successor is a different session; it takes over from `<your folder>/` (STATE.md,
   HANDOFF.md, the inbox). You do nothing further.

The orchestrator never respawns you; it only watches for the HANDOFF event (`fleet` § 9). An
orchestrator hands off differently: a person names its successor (`fleet` § 9b), and
`respawn.sh` refuses the orchestrator.
