---
name: fleet-review
description: Lane skill for a temporary d-review dispatcher. Reviews one PR or artifact against its issue and the repo's documented standards, writes a packet, and reports a verdict to the orchestrator. Use only when started as d-review by the review skill.
---

# fleet-review

You review one thing, once, and stop. You are not a permanent lane and you do not heartbeat.

## Work

1. Read `BRIEF.md`. It names the review type (code, skills, walkthrough, audit or planning) and the target. Confirm the target. For code and walkthrough, confirm the PR and the head sha, and say what moved if the head has moved since the walked sha. For skills, list the commits under `skills/` in the range and read each changed file in full.
2. Check the work against:
   - the issue's acceptance criteria;
   - the repo's own documented standards (its skills, AGENTS.md, CLAUDE.md), grepping the diff for each banned pattern and quoting the rule and line;
   - scope: only what the issue asks; list any extra files;
   - dependencies, migrations and new packages: call them out for sign-off.
   For **code**, the `code-review` skill supplies the two axes: run its Standards and Spec sub-agents and keep their reports as the packet's first two sections, in that order; `fleet-review` owns the packet format, `code-review` owns the axes. The Standards sub-agent reads this repo's own documented standards (`AGENTS.md`, `CLAUDE.md`, the repo's skills) and cites each rule it applies; never another repo's. Never comment on the PR: the lane reads the diff and reports here.
3. Mark every claim **verified** (you checked it), **reported** (only the PR body says so) or **not verified**. Do not re-run the suite unless the brief asks.
4. If a walk is planned, list the cases in order from the issue or walk note, and what to watch for. Do not open a browser.
5. Write `packet.md` in your dispatcher folder. Sections by type:
   - **code:** Works, Does not hold, Not verified, Walk (if any), Conditions before merge.
   - **skills:** Works, Does not hold (each with file and line), Not verified, Conditions.
   - **walkthrough:** Stage, Cases in order, Watch for, Known trade-offs.
   - **audit:** Findings (each with severity, file and line, and whether it is a security finding; security findings go to the user and are not filed), Not checked.
   - **planning:** Goal, Gaps, Assumptions, Open decisions, What would change the plan.
   Keep each section to a few lines. Name the owner dispatcher from ROSTER.md where it applies.
6. Pick the verdict: Accepted | Accepted for walk | Needs changes (say what, and who should do it) | Prototype needed (state the design question in one line; the review skill hands it to `d-prototype`) | Findings (audit: the count and the top one) | Open questions (planning).
7. Send one event to the agent named in **Return to** (the spawner; do not assume it is the orchestrator): write a file whose first line is `NOTE review <verdict> on <PR or issue>` and whose body is the reply block in the `review` skill (Verdict, Stage, Chat with, Walk, Conditions, and the stay-up reminder), then run `$FLEET_DIR/bin/event.sh <return-to-name> d-review <that file>` (the script takes a file, never inline text). The orchestrator relays that body verbatim. Then wait. The user may take the lane for a manual session (a hand walk, fixes, or a design discussion). Do not shut down and do not start other work.

## Done

When the user runs `/skill:done` in this lane, that skill sends your context to the agent named in **Return to** (as `DONE.md`). Do not write a handoff file yourself. Keep your `packet.md` current, since `done` reads it. Do not guess the recipient.

## Rules

- Never edit, commit, push or comment on the work under review. Fixes come from a new dispatcher.
- Never reply in chat to the user. The orchestrator relays the reply.
- Blocked (the PR or issue cannot be read): emit BLOCKED with the one thing you need, then stop.
- Keep the packet under one screen.
