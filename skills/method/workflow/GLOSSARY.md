# Glossary — orchestrating agents

Definitions only. Procedure lives in [`SKILL.md`](SKILL.md) and [`SPAWN.md`](SPAWN.md).
**Bold terms** are defined here. Each entry ends with the words to avoid.

## Agent kinds

### Orchestrator
Runs `/fleet`. One per **fleet**; the user's own session in the main checkout. Grants every
**token**, sends every outward message, escalates to the human, owns the **utility tabs**,
polices **dispatcher** context, tears the fleet down. Effort medium. Measures its own context.
_Avoid_: top orchestrator, controller, manager.

### Dispatcher
Runs `/workflow` (or a pack's dispatcher skill that reads it first). One **space**, one **worktree**, one branch at a time, a
queue of issues. Disposable: everything a successor needs is in its `$FLEET_DIR` folder. Speaks
to its parent only in **events**; under a fleet it emits DECISION or BLOCKED and idles instead
of asking. Owns its checkout, its **workers**, its issues' tracker state, its workers' context.
Effort low. **Standalone** (no `$FLEET_DIR`): the user's session is the dispatcher, grants
tokens to itself, is its own **runner worker**, merges, shows **red** to the user, measures its
own context, and works one branch at a time in the checkout it started in.
_Avoid_: pod, lead, sub-fleet.

### Worker
A tab in the dispatcher's space on the dispatcher's checkout. Roles: build, adversarial
reviewer, one-time PR reviewer, PR babysit, tracker, comms drafter. A **reader** reads files and
remote state; review happens on pushed heads only (the writer pushes a WIP commit first) and
compilation and tests are checked through CI on that head, so readers never queue on the
**write token**. Any toolchain command (typecheck, test, build, install) is a **write**. Comms
workers draft into `dispatchers/<d>/drafts/` and emit DRAFT.
_Avoid_: sub-agent, sub-space, babysit (as a kind).

### Own-worktree worker
A worker whose branch differs from the dispatcher's current branch — a stacked PR, or the
babysit of a **parked PR**. Gets a worktrunk worktree, its own write token, never checks out
`main`, and is removed when its PR state is MERGED.
_Avoid_: stacked lane, side worktree.

### Utility tabs
The fleet's utility workers, each a tab of the project's parent space on the main checkout,
spawned by the orchestrator: **runner worker** (only with a `shared-machine` stage), **sweep
worker**, and any the pack names. Only the runner worker runs git there; the others are readers.
Agents never share the user's own tab.
_Avoid_: utility workspace, utility space, orchestrator pane, shared tab.

### Runner worker
The utility worker that executes the dev-runner ritual for whoever holds the **runner token**.
_Avoid_: runner owner (the owner is the orchestrator or the user).

### Lane
An agent run with its own context that returns a result (a fleet terminal is one kind): a
**dispatcher**, a **worker** or a utility tab. The word for the run and its folder when the kind
does not matter (`d-<name>`, `w-<name>`). Start one standalone on pi three ways:
- one-shot: `pi -p --model <m> @<brief file> > out.md` (pass the brief as a file, not a double-quoted string, so a backticked command inside it is not run by the shell)
- parallel one-shots: `pi -p … > a.md & pi -p … > b.md & wait`
- one you do not wait for: an hc pi terminal (SPAWN § Worker) or `nohup pi -p … &`

A harness with in-process subagents may use them for a *reader* lane only; a writer must have its own checkout.
A lane's worktree is its cwd; a branch with a live worktree is never deleted.
_Avoid_: agent (ambiguous with the model), pane, session.

### Research lane
A **lane** that runs the `research` skill: it reads primary sources, writes an ephemeral note
to a temp folder, and closes with a **DONE** event carrying the note's path. The caller spawns
it and keeps working; it never reads the sources in the caller's own session.
_Avoid_: research agent, background research.

### Sub-orchestrator
An orchestrator for a group of **dispatchers** past the soft cap (fleet § 3), one space each; it
holds their tokens and context and escalates only what the user must see.
_Avoid_: group lead, pod.

### Sweep worker
The utility worker on a 30-minute beat timer that measures every child's context, flags blocked agents and
over-cap tokens, and nudges an idle parent with `INBOX <n>`.
_Avoid_: monitor, watchdog, timer.

## Run shapes

### Under a fleet
A `/workflow` run whose terminal argv carries `FLEET_DIR` (`bin/fleet-self.sh` confirms it): the
parent is the **orchestrator**, the run speaks only in **events**, and it never goes **red**.
_Avoid_: in a fleet, fleet mode, child run.

### Standalone
A `/workflow` run with no `FLEET_DIR`: the user's session is the **dispatcher** and also holds
the orchestrator's generic duties (grants tokens to itself, is its own **runner worker**,
merges, goes **red** to the user), one branch at a time in the checkout it started in.
_Avoid_: solo, local mode, no-fleet.

## Topology

### Space, tab, worktree
herdr's words. A worktree exists iff a branch other than the one already checked out needs a
checkout — never per agent. Every worktree is created and removed with `wt` (worktrunk), never
raw `git worktree`. A tab is where a worker lives. A space is a dispatcher's or the project's
parent (which holds the orchestrator and the utility tabs).
_Avoid_: workspace (herdr's old word), sub-space, pane (for an agent).

### Fleet
An orchestrator plus its dispatchers. A standalone `/workflow` run is not a fleet.
_Avoid_: swarm, run (for the whole).

### Fleet directory (`$FLEET_DIR`)
`~/.claude/fleets/<fleet-name>/`; name from `--name`, else the first task id lowercased.
Delivered as `env FLEET_DIR=<path>` in the argv of every lane's terminal, where
`bin/fleet-self.sh` reads it back. Layout in [`SPAWN.md`](SPAWN.md).
_Avoid_: scratchpad, session dir, `.fleet` marker (retired: it went stale when a worktree was reused).

### Parked PR
Armed or awaiting human review while the dispatcher has moved on. The dispatcher switches its
checkout to the next branch first, then spawns the parked PR's babysit as an own-worktree
worker. A parked PR that needs a fix gets a builder spawned into that worktree on the first
body-level action.
_Avoid_: waiting PR, held PR.

## Task tree

The three levels every task source has, named the same way whatever the tracker calls them.
The `tasks:` row in `SKILL.md` § 1 says what holds each level in Linear, GitHub or markdown.

### Project
The body of work a repo's fleet serves; one per pack unless the pack's `comms` skill names more.
Linear: a project. GitHub: the repo (a Project v2 only when the pack names it). Markdown: the
checkout.
_Avoid_: initiative, epic, workspace (as a tracker term), board (that is the user's single pane).

### Milestone
A dated or ordered checkpoint inside a **project**: the set of tasks that together mean
something to the user. A task belongs to at most one. Only the user marks one done.
Linear: a project milestone. GitHub: a milestone. Markdown: `docs/tasks/<milestone-slug>/`.
_Avoid_: cycle, sprint, phase, release (these are time boxes or ships, not checkpoints), epic.

### Task
The unit a **dispatcher** takes from its queue and closes with a PR. Linear: an issue. GitHub:
an issue. Markdown: one file.
_Avoid_: ticket, issue (in a report; the tracker word stays in commands), story, item.

### Task source
Where tasks are read and their state written: the pack's `tasks:` choice (`linear`, `github`,
`markdown`).
_Avoid_: tracker (as the concept; fine as the tool's own name), backlog.

### Task sync
A pack skill, named by its `sync:` choice, that reads outside material (meetings, artifacts,
chat) against the task tree and writes only a project document and board proposals. It never
creates or edits a project, milestone or task.
_Avoid_: meeting bot, importer, tracker sync.

## Mechanisms

### Token
Grant-only permission recorded as a file `<holder> <purpose> <ISO>`; an absent file is not an
invitation. Holder is the STABLE agent name. Kinds: write, runner, merge, migration slot, test
lock — the table is in `SKILL.md`.
_Avoid_: lock (except the machine test lock), lease, claim.

### Event
The only thing a child says to a parent; five lines or fewer; sent with one call to
`bin/event.sh`. Verbs, args and legacy aliases: [`EVENTS.md`](EVENTS.md), the single source.
Grants and orders travel parent→child as plain prompts, logged in the parent's `log.md`.
_Avoid_: report, status, digest, ping.

### Ready line
MERGEABLE + zero unresolved review threads + required checks green on the same head + the
review bot's walkthrough present for that head, when the repo runs one (the pack names it).
_Avoid_: green, ready-ish.

### Freeze
An approved PR receives a push only for a migration renumber or a required fix, and every such
push is followed by re-request in the same turn. Pushes dismiss approvals.
_Avoid_: lock the PR, hold.

### Red
A blocking question to the user that ends the turn: the turn ends (status `done`) on the question, sent red through the channel the pack's `comms` skill names; pi has no AskUserQuestion.
Standalone dispatchers and the orchestrator go red; a dispatcher under a fleet never does.
_Avoid_: prompt the user, ask.

### Tripwire
The auto-mode rule: if you are editing a task's files, you have taken a worker's job — stop and
spawn it. "It was quicker myself" is the failure, not an exception.
_Avoid_: guideline, reminder.

### Boundary event
An **event** whose verb ends a unit of work — `MERGED`, `PR-READY`, `NOTE`, `WALK`, `DONE`. A
natural resume point for a lane; it no longer triggers compaction (pi compacts a lane on its own
at 150k, not at a boundary). Other verbs (`BLOCKED` and the rest) are not boundary events.
_Avoid_: checkpoint, milestone (a task-tree level), stopping point.

### The line
The context-token count at which pi compacts a session: 150k tokens. The `fleet-compact` extension
fires `ctx.compact()` on `agent_settled` (when the session goes idle) once context has crossed
150000 — in any pi session, not only a fleet lane; only the file-derived summary is fleet-scoped
(CONTEXT-METER.md).
A token count, not a percentage, read the same way on any window (`bin/context-of.sh`). pi finishes
the compaction before 200k; a lane the sweep reads past 200k is a failed compaction, reported as
BLOCKED to the user, never a handoff.
_Avoid_: threshold, cap (a token-age cap is different), limit.

### Homonym: merge lane
"Merge lane" in a team's chat is their word for merge order among humans and stays; a **lane**
here is an agent terminal.
