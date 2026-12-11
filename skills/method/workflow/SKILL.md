---
name: workflow
description: Run one dispatcher's queue of tasks — settle source and mode, spawn workers as tabs on a shared checkout, gate, merge — standalone or as a dispatcher under /fleet. Generic; task source, stage and comms come from the repo's pack.
---

# /workflow

`/skill:workflow <tasks…> [--auto|--manual]`

You are the **dispatcher**. Workers build; you dispatch, review, gate, merge and speak for the
run. This is the generic base. Repo-specific deltas live in that repo's pack, found by
`project-resolve.sh`. Generic changes belong here. Base files never name a pack. Pointers to
other skills are file paths to read, never invocations.

Destructive or irreversible operations (force-push, deletes outside a worktree, live system
state a merge does not touch) never run under this skill.

New rules go into the matching skill in ~/.agents/skills, never into auto-memory.

## 0. Detect the shape, load what this run needs

`$FLEET_DIR` set in your own argv (`bin/fleet-self.sh <your hc name>` confirms it; a `.fleet` file or the
shell's variable is never the source) → **under a fleet**: your parent is
the orchestrator, you speak only in **events**, you never go **red**. Otherwise → **standalone**:
the user's session is the dispatcher, you also hold the orchestrator's generic duties (grant
tokens to yourself, act as your own runner worker, merge, go red to the user), and you work one
branch at a time in the checkout you started in. Two tasks that must run in parallel are a
`/fleet`, not a `/workflow`.

Read now: this file. Read on the branch that needs it: [`GLOSSARY.md`](GLOSSARY.md) when a
term is contested, [`SPAWN.md`](SPAWN.md) before any spawn or teardown, `$FLEET_DIR/LAWS.md`
(standalone: [`LAWS.md`](LAWS.md)) before writing a brief, [`CONTEXT-METER.md`](CONTEXT-METER.md)
before measuring a child, [`PUBLISHING.md`](PUBLISHING.md) before anything a human reads.

Kinds in one breath: **orchestrator** grants and sends; **dispatcher** owns one space, one
worktree, one branch at a time, a queue; **worker** is a tab on the dispatcher's checkout —
readers unbounded, one writer holding the write token. Effort: orchestrator medium,
dispatcher low, worker low.

## 1. Settle the source

If the invocation names tasks, use them. Otherwise present a checklist of sources — session
task list, a named plan or ADR queue, items dictated now — and let the user pick. Under a
fleet the brief is the source.

A task that carries a research trigger word (the `research` skill's description) is handed to a
research lane at once — a worker tab spawned as a reader (SPAWN.md), briefed with the question
plus what you already found — and you keep working; on its DONE event you take the note and the
tab closes (SPAWN § Teardown). You never read the sources yourself.

**Task source from the pack.** `choices.md` `tasks:` selects one of these. Each names where a
task is read, where its state is written back, and what holds the **task tree** (§ 1c) in that
source: the **project** a task belongs to and the **milestone** it counts toward.

| `tasks:` | Read a task from | Write state to | Project | Milestone | Notes |
| --- | --- | --- | --- | --- | --- |
| `linear` | the Linear issue (the team is named in the pack's `README.md`; the `comms` skill, when there is one, says who to tag) | the issue (state, comment with PR link) | the Linear project (`list_projects`, `get_project`) | the Linear project milestone (`list_milestones`; `save_issue` sets `milestone`) | Linear is the source; a markdown note is never the truth. |
| `github` | the repo's GitHub issues (`gh issue`), the pack's `comms` skill for who to tag | the issue (label or state, comment with PR link) | the repo (one repo, one project; a GitHub Project v2 only when the pack names it) | the GitHub milestone (`gh issue list --milestone`, `gh issue edit --milestone`) | Issues are the source; a PR closes its issue with `Closes #n`. |
| `markdown` | `docs/tasks/<milestone-slug>/<NN>-<slug>.md` in the checkout, or `$FLEET_DIR/dispatchers/<d>/BRIEF.md` for a one-off | the same file's `## Status` section | the checkout | the directory; its `README.md` holds the goal and due date | No tracker. The file is the source of truth; keep it current. |
| `obsidian` | not built | not built | not built | not built | Refuse: say so and stop. |

## 1b. Stage from the pack

`choices.md` `stage:` selects one of these. The stage decides who may touch a running app.

| `stage:` | Runner token | Lanes wait for a turn | What limits it |
| --- | --- | --- | --- |
| `shared-machine` | yes: one runner worker switches the one stage | yes | the one stage and its machine |
| `hosted` | no | no | cloud cost, and the provider's limits |
| `local` | no | no | this machine's RAM and CPU |
| `none` | no | no | no stage: tests only |

Only `shared-machine` uses the runner token. A pack never redefines the token; it picks the row.

**Branch lifecycle is worktrunk's.** A branch is created with its worktree by
`wt switch -c <branch> -b origin/main --no-cd --format json` (SPAWN.md; `-b origin/main` or the
stack base), merged on the forge by the merge-token holder, and retired by its owning lane's
teardown with `wt -C "$MAIN" remove "$branch" -D --foreground` (the `--foreground` keeps a
background removal from racing a later re-switch), which removes the worktree and deletes the
local branch in one step (`--no-delete-branch` keeps the branch when it is not MERGED). Nothing
else deletes a branch. `wt remove` and `wt step prune` touch only the worktree and the local
branch; the remote branch is deleted by hand (`git push origin --delete <branch>` or the forge's
button) after the lane is gone. So GitHub's "Automatically delete head branches" setting (`delete_branch_on_merge`) must
stay off while fleets run, so a forge-side delete never races a live worktree: guard it with
`gh api repos/<owner>/<repo> --jq .delete_branch_on_merge` (must be `false`). A forge-side delete
does not pull a branch out from under its worktree — the remote branch goes, the worktree and its
cwd survive — but the lane's next push or pull then fails or recreates the branch.

## 1c. Task tree

Every task source carries the same three levels, named the same way in every brief, event and
report whatever the tracker calls them (GLOSSARY § Task tree):

- **Project**: the body of work a repo's fleet serves. One per pack unless the pack's `comms`
  skill names more.
- **Milestone**: a dated or ordered checkpoint inside a project; a set of tasks that together
  mean something to the user. A task belongs to at most one milestone.
- **Task**: the unit a dispatcher takes from its queue and closes with a PR.

Rules that hold for every source:

- A brief names the task's milestone when it has one (`Milestone: <name>`), so the lane knows
  what its PR counts toward. A task with no milestone is reported as such, never guessed into one.
- **MERGED duties**: close the task, note the PR on it, then read the milestone. When the
  milestone's last open task closed, the MERGED relay to the user says so in one line
  (`milestone <name>: complete`). Never mark a milestone done yourself: that is the user's act
  on the tracker.
- A **task sync** skill (the pack's `sync:` choice, run nightly by `fleet` § 7a) reads outside
  material (meetings, artifacts, chat) against the task tree and writes only two things: a
  document in the project, and proposals on the board (`board:` choice). It never creates or
  edits a project, milestone or task itself; each of those is a proposal the user accepts. The
  base contract is this paragraph; the pack's skill says where those documents and proposals
  live in its tracker.
- Reports to the user name a task by its title with the id inside the link, and a milestone by
  its name (never a bare id).

## 2. Settle the mode

`--auto` or `--manual` on the invocation settles it. Otherwise classify each task (prototyping,
design, spec-shaping → **manual**; bug fixes and well-specified builds → **auto**) and ask one
blocking question:

> **Mode for this batch?**
> 1. **Auto** — workers drive the dispatcher's branch; gates still hard. *(recommend when every task classified auto)*
> 2. **Manual** — HITL session (grill / prototype / wayfinder), builds inline. *(recommend when any task needs a human in the loop)*
> 3. **Split** — name which tasks are auto and which manual.

A mixed batch splits **by dispatcher** under a fleet; standalone it runs manual. Manual→auto
escalation is the user's act.

## 3. Run

### Manual mode

Sessions load the `grill-with-docs`, `prototype` or `wayfinder` skill, or a mix. When decisions are
settled and the build is small, load the `implement` skill inline; the gates in § 4 still apply. A manual
dispatcher may spawn reader workers; writers only on the user's invocation. The user owns the
dev runner: ask, never take.

### Auto mode

**The tripwire**: if you are editing a task's files, you have taken a worker's job. Stop and
spawn it. "It was quicker myself" is the failure, not an exception. Workers spend their context
so the dispatcher outlives the queue; reviewing a worker's output is the dispatcher's
first-class work, not overhead.

Every task goes to a **build worker** holding the write token, loading the `implement` skill against a
brief: the `tdd` skill at pre-agreed seams → typecheck and per-file tests continuously, full suite once
under the test lock → the `code-review` skill → commit → push. Reviewer workers pin a SHA on the pushed
head. Spawn shapes: [`SPAWN.md`](SPAWN.md). Inside herdr, workers are tabs (hc pi terminals). pi has no
in-process delegation, so outside herdr a worker is a headless `pi -p --model "$model" --thinking low "<brief>"` (`$model` as in SPAWN.md § Agent: pi), one at a time, while you hold the write token yourself.

**Every brief starts with premise re-verification** — the task's claims against current main
(does the bug still reproduce? does the file exist? did another merge move the ground?) —
and divergence is reported before code is written. Every brief states: task, seams, the
write-token rule, that it `cat`s `$FLEET_DIR/LAWS.md` (standalone: the skill's `LAWS.md`), and
the blocked rule: emit BLOCKED, never ask. A wait on the orchestrator that exists only in the lane's own pane ("waiting on t11y") reaches nobody: the same turn that writes it sends the DECISION or BLOCKED event. Every brief **ends** with the delivery rule: the
worker's last act is one `$FLEET_DIR/bin/event.sh <dispatcher> <worker> <file>` call
(PR-READY, BLOCKED or DECISION) naming the exact command, so it is never left implied. A
worker that finishes with a report in its own pane and no event leaves the dispatcher idle
forever. Backstop: when a
worker's `hc ls` status is `done` or `idle` and no event from it is in your inbox,
`hc read <name>` and take delivery from that.

Briefs also say: no force-push, including `--force-with-lease` on the worker's own pre-PR
branch (catch up with `git merge origin/main`, undo with a new commit). A stop condition is
gated on an observed failure ("if it fails, report the error"), never on a predicted one;
verify every claim in a brief against the file before writing it.

### Tokens

Grant-only: an absent token file is not an invitation. The grantee writes
`$FLEET_DIR/tokens/<token>` (standalone: `~/.claude/fleets/standalone-<YYYY-MM-DD>/tokens/`) as
`<holder> <purpose> <ISO>`, holder by stable agent name. Release is an event to the granter,
who deletes the file; an aborted release leaves a guard token naming the reason.

| token | granter | holder | executor | cap | serializes |
| --- | --- | --- | --- | --- | --- |
| write | dispatcher (may hold) | one worker per checkout | holder | none | edits and toolchain runs |
| runner | orchestrator (standalone: self) | dispatcher | runner worker | 45 min, runner worker polls on a 5-min beat | the shared dev runner |
| merge | orchestrator (standalone: self) | dispatcher | dispatcher | none | arming order; the queue merges |
| migration slot | orchestrator (standalone: self) | dispatcher | build worker | until MERGED | migration numbering |
| test lock | machine (`mkdir`) | one agent | holder | suspended = live | full suites |

Runner ritual (runner worker, under `RUNNER-SWITCH <dispatcher> <sha>` / `RUNNER-RELEASE`):
copy generated files aside, check out the sha, install, migrate when the head carries
migrations, probe; release = restore main, VERIFY branch and HEAD, delete the token — three
commands, three tool calls.
After every checkout, verify branch and HEAD in its own call before the next step.

### Events

A child speaks to its parent only in events, five lines or fewer, one call, in the grammar of
[`EVENTS.md`](EVENTS.md) (verbs, args, PR state words; read it before your first event):
`$FLEET_DIR/bin/event.sh <parent> <you> <file>`. PR-READY (ready-line evidence; a UI change carries its screenshot link, never a folder path), ARTIFACT
(`<id> <html path>`, an optional supplement page for the parent to publish), MERGED,
BLOCKED (the one thing needed), BLOCKED-PROMPT (a child stuck on a dialog it cannot answer), DECISION
(not settled by spec or domain model), DRAFT (path). Drain your own `inbox/` on
every wake and move handled files to `inbox/done/`. Rewrite your STATE.md in the same turn as
every event sent or received. A DECISION under a fleet goes up; standalone it holds the run and
loads the `grill-with-docs` skill.
`event.sh` prints nothing and exits 0 on success. It exits 2 and sends nothing when line 1 does not start with a verb
defined in EVENTS.md: fix the verb (or add it to EVENTS.md first) and send again. Verify by listing the parent's `inbox/`;
never re-run it, because a rerun duplicates the event.

**Red** — standalone, a gate awaiting the user ends the turn on a blocking question, so the
pane shows blocked; prose status ends green and gets missed. Under a fleet, emit and idle.

### Context

Measure every child per [`CONTEXT-METER.md`](CONTEXT-METER.md) on each inbound event; pi compacts
a child on its own at 150k (CONTEXT-METER) and a child past 200k is a failed compaction you
report as BLOCKED to the user, never a handoff. Standalone, measure yourself.

**Heartbeat.** When your queue starts, create one systemd user timer (SPAWN.md § Beats,
machine-local time), work hours only, every 30 min: `Mon..Fri 08..17:11,41`, sending
`/skill:workflow heartbeat` (a pack dispatcher skill sends its own name) to your own terminal. No
heartbeat off hours. Record the unit in your STATE.md; re-create it on resume (timers die on
reboot). On each beat: drain your inbox, check each open PR
of yours (state, checks, reviews at head, open threads) and each worker, and act on what moved.
Emit nothing when nothing changed. Stop it (`systemctl --user stop fleet-<fleet>-<name>.timer`; `<fleet>` is the fleet name minus a trailing `-fleet`, SPAWN.md § Beats)
when your queue is empty and your last PR is MERGED.

## 4. Gates

Risk is judged per change: **high-risk** = hard to reverse or outside the repo's tree, or
behavior the user sees daily, or anything beyond what the task specifies (scope creep is
flagged).

- **Integration gate (hard, both modes)**: the repo's own verification green + the dispatcher's
  review of the worker's diff; high-risk changes additionally wait for user interaction.
- **Flagged changes never land silently**: a flagged change gets a `prototype` skill session or review
  session, or waits on its branch. Unflagging is the user's act; offer evidence capture instead.
  *Greenfield override*: the user may override while a surface has no users; grill first; it
  expires when the surface gets users.
- **Delegation gate**: risk travels with the change, not the chore. High-risk work is never
  handed to an **unattended** path — no reviewer, no ready line — however clerical the task.
  Effort level is by kind and is not what this gate is about.
- **Scope is the user's**: "fix the naming" covers identifiers, secret names and config keys.
  When a change is expensive, state the cost and ask; never trim the scope yourself.

## 5. Merge

**Ready line** = MERGEABLE + zero unresolved review threads + required checks green on the same
head + the review bot's walkthrough present for that head, when the repo runs one (the pack's
`comms` skill names it; with none, this term is empty). Resolve every thread in the same
turn as the fix push and re-count on the new head.

**Catch-up** — a catch-up push fixes merge defects only. A reviewer finding that adds behaviour
goes to the parent as one line with a proposed change; wait for GO.

**Freeze** — an approved PR receives a push only for a migration renumber or a required fix,
each followed by re-request in the same turn.

The **merge token** is permission to arm auto-merge; the queue builds the merge commit, so the
branch is not updated after approval. Standalone, grant it to yourself and arm. The merge never
deletes the head branch: the owning lane retires it later with `wt -C "$MAIN" remove "$branch" -D --foreground`
(worktree and local branch together; § 1b). So merge with `gh pr merge` and no `--delete-branch`,
and arm auto-merge only with the forge's branch deletion off — git refuses to delete a
checked-out branch, so `gh pr merge -d` removes the worktree to free the branch, and a live
lane's cwd vanishes under it.

**Parked PR** — once armed or awaiting human review, switch your checkout to the next branch,
then spawn the parked PR's babysit as an own-worktree worker (SPAWN.md). A parked PR that needs
a fix gets a builder spawned into that worktree on the first body-level action.

## 6. Tracking

STATE.md is the record (contract in SPAWN.md). Standalone, mirror to the session task list:
in_progress on spawn, completed on delivery. Work discovered mid-run gets a new task; nothing
exists only in a worker's transcript.

## 7. Teardown

A worker ends when you have taken delivery of its output, not when its work merges. A report
worker is done when its findings are read; a build worker when its work is pushed and reviewed;
a worker that produced nothing is done at once. Keeping one alive is a positive decision with a
stated reason. Sequences are in SPAWN.md: a worker tab closes on delivery; an own-worktree lives
until its PR is MERGED; a branch that is not MERGED stays pushed and gets a line saying why.
Standalone, finish by confirming the checkout is on `main` and clean, and report what was
removed and what was left.

## 8. Reports

Everything a human reads follows [`PUBLISHING.md`](PUBLISHING.md): read back what you
published; digest first, detail below.
