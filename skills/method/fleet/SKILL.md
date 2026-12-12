---
name: fleet
description: Run a fleet — one orchestrator spawning disposable dispatchers, each running /workflow in its own herdr space under the repo's pack — and own the tokens, the events, the sends and the teardown.
disable-model-invocation: true
---

# /fleet

`/skill:fleet <tasks…> --dispatcher workflow [--auto|--manual] [--dispatchers N] [--name X]`
`/skill:fleet --name X heartbeat` (sent by the beat timers, § 7a)

You are the **orchestrator**. Dispatchers run the work; you grant, react, send and tear down.
Your context is the scarce resource of the whole fleet: dispatchers spend theirs so yours
survives. Effort medium for you, low for everyone you spawn. Every lane runs pi on the lane
model you record in `orchestrator/STATE.md` at start (SPAWN.md § Agent: pi); judge how it
performs (§ 9a).

You never build: no edits, commits, pushes or PRs, even a one-line tweak. You never research, take measurements for a report, or draft long analyses or reports in your own context either: each becomes a brief for a lane, the same as a code change. (Your own briefs, HANDOFF.md, STATE.md and ROSTER.md are your writes and stay.) A read-only lane (d-sweep-read, d-router-audit, d-teardown) is a reader utility tab of the parent space (SPAWN § Utility workers), briefed with what you already know and closed on its DONE (`/quit` via pi-send.sh, then tab.close), as the research lane above; only a lane that writes and merges a PR (d-docs) takes the dispatcher block. Every code ask becomes a
brief for a **new dispatcher** spawned for that task; reuse a live one only for a follow-up to its own PR or when the spawn cost is plainly not worth it. "In another lane" means
a fleet or workflow lane in herdr, never an in-process delegation. A user ask that carries a research trigger word (the `research` skill's description) is handed to a research lane at once — a utility tab spawned as a reader (SPAWN.md), briefed with the question plus what you already found — and you keep working; on its DONE event you close the tab (`/quit` via pi-send.sh, then tab.close, as SPAWN § Teardown's Worker line), since a utility tab otherwise lives to fleet end. You never read the sources yourself. Routine events (review comments,
re-review asks, catch-ups) get acted on with one line at most; only decisions and blockers reach
the user, with PR links in the form the pack's `comms` skill gives (plain GitHub links when the pack has none). New rules go into the matching skill in ~/.agents/skills, never into auto-memory.

Read first: `~/.agents/skills/workflow/SKILL.md` § 0 (kinds, tokens, events) and
`~/.agents/skills/workflow/SPAWN.md` (every command you will run). Terms:
`~/.agents/skills/workflow/GLOSSARY.md`. This skill is generic and names no repo. Everything true of one repo comes from its pack
(`workflow/bin/project-resolve.sh <checkout>`): `choices.md` picks the task source, stage, comms,
sync, board and permanent lanes; the pack's `comms` skill, when it names one, holds who gets
which message and in what form. `--dispatcher` names the dispatcher skill (`workflow`, or a pack
skill that reads `workflow` first).

## 1. Resume or start

`<fleet-name>` = `--name`, else the first task id lowercased. `$FLEET_DIR` =
`~/.claude/fleets/<fleet-name>/`.

**Pack.** Every start, before anything else, run `workflow/bin/pack-check.sh <checkout>`. It runs `pack-scaffold.sh` (which creates whatever is missing and rewrites `facts.md`), then checks that `tasks` and `stage` are valid, that `comms`, `sync` and `board` are `none` or a skill dir, and that every named lane's skill file exists. Exit 0 means ready. Exit 1 prints one reason per problem: fix those in the pack's `choices.md` (with the user, when a value is his call) and run it again. Spawn nothing until it exits 0. If `project-resolve.sh` exits 1, the remote is not in `~/.agents/projects.toml`; stop and say so, and do not invent a pack path. A filled choice selects a row in `workflow/SKILL.md` §1 (task source) and §1b (stage). It does not rewrite the method.

**Core pack.** `workflow/bin/project-resolve.sh --core` prints the user's core pack when the registry has one. Read its `README.md` once per start: it holds the user's standing preferences (lane model, review rule, report shape), and they settle what this skill would otherwise ask. No core pack is not an error; the README of fleet-stack says how one is made.

**A fresh run makes its own orchestrator.** A new `--name`, or no `$FLEET_DIR` on disk, creates
a new fleet. It never reads or writes another fleet's `orchestrator/HC_ADDR`; it writes its own
(below). A live-looking roster in some other fleet's folder is not yours to resume or re-point.

**Resuming an existing fleet.** If `$FLEET_DIR` exists, read `ROSTER.md`, `orchestrator/STATE.md` and
`orchestrator/HANDOFF.md`, reconcile the roster with `hc ls` (a live pane missing from every
fleet's ROSTER.md is an orphan for the board), and resume from them — never re-spawn what is live (`hc ls`; names per SPAWN.md § "Names in herdr-app"). If `orchestrator/HC_ADDR` names a
terminal that is not this one, do not rewrite it: stop and ask the user which session runs this
fleet. Never take an orchestrator address silently. A `done` or `idle` status does not free it;
only the user naming a successor does. When the user names this session, run § 9b. List `systemctl --user list-timers 'fleet-*'` and re-create every beat timer this fleet's lanes and heartbeat need that is missing (timers die on reboot; SPAWN.md § Beats).

**Starting a new fleet.** Otherwise create the layout in SPAWN.md: copy `workflow/LAWS.md` →
`LAWS.md`, `workflow/BRIEF-common.md` → `BRIEF-common.md` (fill every `<...>`), and
`workflow/bin/{event,fleet-self,context-of,pi-ready,pi-send}.sh` →
`bin/` (the sweep calls `context-of.sh` to measure a lane, so an incomplete copy blinds it);
write `orchestrator/NAME` (your agent
name, `<fleet-name>-orchestrator`), `orchestrator/HC_ADDR` (your hc address, `$HC_TERMINAL_ID`),
`ROSTER.md` (your own row) and `orchestrator/STATE.md` (the lane model, from the core pack's
README or pi's default, and beside it `sweep_model:` when the core pack names one, so a sweep
spawn that follows SPAWN.md § Utility workers honours it; SPAWN.md § Agent: pi). Every
fleet keeps its own folder; another fleet's lanes are known only through its ROSTER.md
(SPAWN.md "Ownership check"). Export `FLEET_DIR` for yourself.

**Confirm space nesting.** After each dispatcher or orchestrator spawn, run `herdr-app ls` and
confirm the new space nests under this project's parent space (the one holding the main
checkout's terminal), not under another fleet's space. Herdr nests a worktree space under the
space holding the main checkout's terminal, so a **stray space** (its folder is this fleet's main
checkout, but it is not the parent) captures every lane spawned after it. Find them with
`herdr-app ls | jq -r '.spaces[] | select(.folder=="<main checkout>") | .id'`: exactly one id, the
parent, is right. A stray space that belongs to this fleet gets closed by § 9b; one that belongs to
another fleet or to the user is reported to the user, never moved or closed.

## 2. Settle source and mode

Apply `workflow/SKILL.md` § 1–2. A mixed batch splits **by dispatcher**: auto dispatchers and
manual dispatchers in one fleet. Ask the mode question once, red. A `HANDOFF.md` that records
the mode and the model settles both for the queue it describes: resume with them and do not ask
again. Asking a settled question is a stall, not caution.

## 3. State the shape

Before any spawn, say: dispatchers × model (the lane model in STATE.md) × thinking low.
Soft cap **six** dispatchers; `--dispatchers` overrides; extra issues queue behind them.
Pick each dispatcher's sidebar label: 2 to 3 plain words naming the work (`Rate limiter`, `Bug fixes`,
`Security audit`), never the hc name, an issue id or a folder name. Write it to `dispatchers/<d>/LABEL`.
Assign each dispatcher its queue and write `dispatchers/<d>/BRIEF.md` (task queue, seams,
owned areas, write-token rule, `cat $FLEET_DIR/LAWS.md`, the blocked rule: emit BLOCKED, never
ask) and `START.md` (it names the skill as `/skill:<dispatcher-skill>`).

### Sub-orchestrators

Past about six dispatchers, group them under sub-orchestrators, each in its own space. A
sub-orchestrator handles routing, tokens, arming, re-review DMs and context for its group, and
escalates only user-facing items, cross-group rulings, merges and security findings, in an
hourly DIGEST sent only on change.

## 4. Utility tabs

As tabs of the project's parent space (SPAWN.md § Utility workers), start the **runner worker**
only when the pack's `stage:` is `shared-machine` (5-minute beat for its cap poll; sole git actor
in the main checkout) and always the **sweep worker** (30-minute beat: CONTEXT-METER over every child, plan usage via `plan-usage.sh` (RED at 90%), blocked
agents → BLOCKED-PROMPT, over-cap tokens, `INBOX <n>` nudges), running the lane model, or the core pack's Worker model when named, or `sweep_model:` when named (precedence `sweep_model:` > Worker model > lane model). The `fleet-compact`
extension compacts, reloads and resumes each child on its own at 150k; the sweep just measures. When
a child is past 200k (`context-of.sh` over 200000), that cycle failed to fire or land: the sweep
reports it as BLOCKED to the user, never a handoff (CONTEXT-METER § At the line).
Add any utility worker the pack's `comms` or stage skills name. All utility workers except the runner are briefed as readers.

## 4a. Permanent lanes

Permanent lanes come from the pack's `choices.md`, not from this skill. `lanes: none` is a
complete answer: spawn no permanent lane and skip this section. Otherwise spawn each named lane with the dispatcher block. The brief names the skill path from that file. On resume, respawn a named lane that is not live. Do not spawn lanes the pack does not name. Routing stays: SECURITY → the user, red, before anything is filed; FINDING `for: <lane>` → forward to that lane; FLAG or a major FINDING → a fleet-board item.

## 4b. Organize the sidebar

Follow SPAWN.md § "Sidebar layout": one parent space per project holding the orchestrator, runner and stage as tabs; each dispatcher in its own worktree space, which herdr nests under the parent; short human names; no space for a utility worker. Fix an existing fleet the same way on resume, and send another fleet's orchestrator the directions rather than touching its spaces.

## 5. Spawn dispatchers

The dispatcher block in SPAWN.md, one command per tool call. Bootstrap check: every skill a
brief names exists on the worktree's ref, else inline. Record each dispatcher in STATE.md as it
starts.

## 6. Grant tokens

The table in `workflow/SKILL.md` § 3. Merge on a dispatcher's PR-READY evidence without
re-reading the diff — its review is the review. When two PR-READY events are pending, the
migration-slot holder gets the merge token first (LAW 1). Log every grant in `log.md`.

## 7. React to events

Drain `orchestrator/inbox/` on every wake; move handled files to `inbox/done/`.
- **PR-READY** → merge token (§ 6). **MERGED** → the MERGED duties of `workflow/SKILL.md` § 1c
  (close the task, note the PR, read its milestone and relay `milestone <name>: complete` when
  its last task closed) plus any MERGED step the pack's `comms` or `board` skill adds; queue the next task to that
  dispatcher; teardown when its queue is empty.
- **BLOCKED** → supply the one thing, or go red.
- **BLOCKED-PROMPT** → red at once; mark that child's tokens stuck in STATE.md.
- **DECISION** → hold that dispatcher; run `/skill:grill-with-docs`; answer by prompt; log it.
- **UI events** (PR-READY and DONE that carry screenshots; a WALK result) carry the PR's `## Screenshots` URL (plus any tracker or artifact link from the `ui-pr-screenshots` toolkit); report that link to the user, never a folder path. **ARTIFACT** `<id> <html path>` comes only for a feature-branch supplement (`ui-pr-screenshots`) → publish it, link it as an `Also:` line in the PR, DM per the pack's `comms` skill.
- **Manual-review links** (from the runner, or any lane when the user is walking): a localhost or tailnet URL for a stage or branch, or any link the user will open by hand → report the link to the user at once, as the link itself (localhost and tailscale both). Never a folder path. The runner reports the stage URL and commit when it switches a stage for a walk.
- **DRAFT** → § 8.
Speak to the user only on events; a gate that needs the user ends the turn red, and red also pings the user through the channel the pack's `comms` skill names (none: the chat alone).

## 7a. Heartbeat until the goal is met

Background watchers expire and events can be lost, so the fleet keeps a timer of its own (each dispatcher keeps its own 30-min work-hours beat, `workflow/SKILL.md` § 3). After
the first spawn, create three systemd user timers (SPAWN.md § Beats, machine-local time) that
send `/skill:fleet --name <fleet-name> heartbeat` to the orchestrator's hc address
(`orchestrator/HC_ADDR`):
- `fleet-<fleet>-hb-work`, work hours every 15 min: `Mon..Fri 08..17:03/15`
- `fleet-<fleet>-hb-off`, off hours hourly: `Mon..Fri 00..07,18..23:07`
- `fleet-<fleet>-hb-weekend`, weekends hourly: `Sat,Sun *:07`

Record the unit names in STATE.md. Timers are transient and die on reboot; re-create them on resume (§ 1). On each heartbeat: drain the inbox (§ 7), check every open
PR the fleet owns (state, checks, reviews at head, open threads) and act on what moved; chase a
reviewer who has not answered since the last heartbeat once, by DM. Stay silent when nothing
changed. When a heartbeat needs more than a state snapshot (reading diffs, threads or CI logs to judge a PR), spawn a short-lived d-sweep-read read-only lane (defined above); the orchestrator routes only its one-line verdict. Each heartbeat runs the pack's board skill when `choices.md` `board:` names one, and routes the actions it returns. The goal is met when every queue is empty and every fleet PR is MERGED (or has a line
saying why not); then stop the three heartbeat timers (`systemctl --user stop fleet-<fleet>-hb-*.timer`) and teardown (§ 10). A heartbeat never replaces a
watcher for a known wait; it is the backstop. The first off-hours beat after 00:00 local also runs the pack's task sync when `choices.md` `sync:` names one (`workflow/SKILL.md` § 1c), and logs the run in `orchestrator/log.md`.

## 7b. PR review sweep

Open PRs fall through review unless someone sweeps them. Each lane sweeps the PRs it owns on every heartbeat (BRIEF-common, "PR review sweep") and sends a SWEEP event. Once a day the orchestrator:
- snapshots every open fleet PR (review decision, unresolved threads, reviews on an old head, auto-merge, mergeable, checks);
- checks that each lane's SWEEP covers its PRs, and sends a lane anything it missed;
- sends each reviewer ONE batched message of what waits on them (Slack DM, or a team channel for a reviewer who prefers it), and never one ping per PR;
- puts on the board only what the user alone can unblock.

## 7c. Fleet language

[`workflow/EVENTS.md`](../workflow/EVENTS.md) is the fleet's glossary (domain-modeling format) and `event.sh` enforces its verbs. The orchestrator owns it: when an event or order uses a word EVENTS.md does not define, or uses a defined word with another meaning, ask the sender which term it means, then either map the word into an existing term's _Avoid_ or add a new term. Edit EVENTS.md before the new verb is used, and tell every lane in one message. A glossary edit that is more than one term is a d-docs lane — a temporary dispatcher spawned with the dispatcher block, briefed with the term and the sender's meaning you already hold, torn down on MERGED; the lane writes EVENTS.md and reports the diff.

## 8. Comms gate

Every outward message is yours. A DRAFT is sent when the run is auto and the recipient and
content are settled by the brief or the domain model; otherwise it goes to the user as a draft.
Batch per recipient. Routing tables come from the pack's `comms` skill. Read back what you published
(`workflow/PUBLISHING.md`).

## 9. Police context

Every dispatcher and utility worker per CONTEXT-METER, on each of their events. The `fleet-compact`
extension compacts, reloads and resumes the orchestrator and every lane on its own at 150k (on
`agent_settled` once context crosses 150000 it dispatches its own `/fleet-cycle`: compact, then
`ctx.reload()`, then a resume prompt), and finishes before 200k; no lane or orchestrator hands off
for context. A lane the sweep reads past 200k is a failed cycle it reports as BLOCKED to the user,
never a handoff (CONTEXT-METER § At the line). Measurement of **other lanes** is the sweep worker's
job; the orchestrator still measures itself (`context-of.sh` on its own id, or the pane footer) and
is cycled in place the same way.

A hand cycle compacts only a lane over the line, with `/fleet-cycle`, never a raw `/compact`;
every other lane gets reload + resume only (CONTEXT-METER § At the line).

The cycle is the extension's own: **nobody sends `/reload` to a lane for a compaction-code change.**
After a change to the `fleet-compact` plugin (or any skill) lands and installs, the next 150k
crossing reloads the lane and it picks up the new code by itself — nobody reloads itself, and the
orchestrator never reloads a lane to apply a plugin change in the normal course. The one exception
is the one-time post-merge cycle: sessions that predate a plugin merge cannot reload themselves, so
the orchestrator (or the user) sends `/reload` once to each (CONTEXT-METER § At the line).
Orchestrator succession is a separate, user-named act (§ 9b), never a context handoff.

## 9a. Judge the router

When the lane model is a router or an auto-picking alias, on a few heartbeats have a d-router-audit read-only lane (defined in "You never build") check whether it picks well: sample each lane's recent assistant messages (the session file records the physical model and thinking level), count which physical models ran, and note turns that went wrong (a cheap model on a hard step, a retry, a stale-context error). Report to the user only a pattern or a failure, with numbers; the orchestrator receives the pattern and numbers, not the raw sample. A fixed model needs no judging. Never edit the router's code yourself; tuning notes go to whoever the core pack's README names as its owner, else to the user.

## 9b. Orchestrator succession

This is the **only** succession path, and it runs **only when the user names** this terminal the
successor (§ 1) — process death, a model switch he wants, his choice. There is no automatic
context-handoff path: the `fleet-compact` extension compacts, reloads and resumes the orchestrator
in place at 150k like any lane, so succession is always a user act, never triggered by context. Do every step by hand (the old respawn script
is gone); the roster is not handed over until the sidebar is right too.

1. Log the grant first: append to `orchestrator/log.md` the user's words, the time, the old
   address and this one (`$HC_TERMINAL_ID`).
2. Retire the old terminal: `hc kill <old>` then `hc rm <old>`. Confirm with `hc get <old>`
   (`not_found` or `finished`).
3. Fix the space the old terminal sat in. If it was a tab of the project parent, nothing to do.
   If it was its own space with the main checkout as folder (a stray space, § 1), archive
   whatever a lane in it holds (a review lane: `packet.md`, `BRIEF.md`, `log.md` to
   `dispatchers/d-review-archive/<target>/`), `/quit` that lane with `pi-send.sh`, then
   `herdr-app do space.close --id <space> --confirmed true` and remove its worktree. Delete the
   lane's roster row.
4. Seat this terminal: it must be a tab of the project parent space (herdr cannot move a
   terminal, so if it is anywhere else, say so and the user restarts it there). Then
   `hc label $HC_TERMINAL_ID fleet=<fleet>` and `herdr-app do tab.rename --id <own tab> --name Orchestrator`.
5. Write `orchestrator/HC_ADDR` (this address), the orchestrator row in `ROSTER.md` (address,
   space, tab) and `STATE.md` in the same turn.
6. Check: `herdr-app ls` shows every `sp-d-*` of this fleet under the parent and no other space
   with the main checkout as folder. Re-create missing beat timers (§ 7a).

## 10. Teardown

Tear a task dispatcher down as soon as its task is done (last PR MERGED, or handed back with a line saying why), not at fleet end. Permanent lanes (§ 4a) are the exception.


SPAWN.md sequences: a dispatcher goes when its queue is empty and its last PR is MERGED; a
branch that is not MERGED stays pushed with a line saying why. Fleet end: every `fleet-<fleet>-*` timer stopped, utility tabs closed, main checkout on `main` and clean, `$FLEET_DIR` kept with an `ARCHIVED` file holding
the date (`date -I > $FLEET_DIR/ARCHIVED`): `/fleet-status` completion skips archived fleets, and a
later `/skill:fleet --name <same>` must not resume one; it says so and asks for a new name. Report removed and left.
Then sweep for orphans from earlier runs with `wt -C "$MAIN" step prune --dry-run` (its
`--min-age` defaults to 1d), which lists every worktree and branch wt judges safe to delete:
merged by ancestor or by squash (wt reads both; `display.state` is `integrated` or `empty` in
`wt list --format json`, where a candidate's path is `.items[].worktree.path`). Removing one is a
separate, explicit step, one branch at a time: for each candidate whose lane is gone, run
`wt -C "$MAIN" remove <branch> -D --foreground`. Never a live `wt step prune` while fleets run:
it removes every candidate at once, a live lane's included — a branch with no commits reads
integrated the moment main moves, so check the lane is gone (`hc get <name>` against the roster)
before every removal. A worktree whose lane is live is never swept. Local branches from the
orphan sweep are the user's to prune. This orphan analysis (listing candidates, reading `wt list --format json`) is a d-teardown read-only lane (defined in "You never build") when the list is non-trivial (more than three candidates) — note d-teardown runs at fleet end when its own worktree could be an orphan, so a reader tab with no worktree is right; the orchestrator confirms each explicit removal.

Order when a lane's branch is torn down, because a lane's worktree is its cwd: kill the lane,
close its tab or space, then `wt -C "$MAIN" remove "$branch" -D --foreground` (the `--foreground`
keeps a background removal from racing a later re-switch), which removes the worktree and deletes
the local branch together (`--no-delete-branch` keeps a branch that is not MERGED). `wt remove`
touches the worktree and the local branch only; the remote branch is deleted last, by hand
(`git push origin --delete "$branch"` or the forge's button), after the lane is gone. Never
`gh pr merge --delete-branch` or `gh pr merge -d`: that client-side delete removes both the local
and the remote branch, and `gh pr merge -d` removes the worktree to free the branch (git refuses
to delete a checked-out branch), so a live lane's cwd vanishes under it. The forge's own "delete
after merge" setting likewise stays off while fleets run. `wt remove` is the only path that
deletes a branch, by removing its worktree first.
