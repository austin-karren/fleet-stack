# Spawn shapes, fleet directory, succession

The single home for every spawn command. Read the JSON that each command returns; never
predict an id. Quote every value. One command per tool call (LAW 8).

## Agent: pi

Every lane runs pi: `env "FLEET_DIR=$FLEET_DIR" pi --model "$model" --thinking low`.
`$model` is the lane model the fleet's `orchestrator/STATE.md` records; the orchestrator sets
it at start from the core pack's README ("Model for lanes", `fleet` § 1) and, with no core
pack, from pi's default model (`pi --list-models` shows the ids; a provider-pinned id is
`<provider>/<model>`). A lane started before a model change takes `/model <id>` through
`pi-send.sh`. Thinking is low for every lane unless the brief says otherwise. pi has no
permission classifier, so tools run ungated; LAW 8 (one command per tool call) still holds, by
discipline.

**Slash commands.** `hc send` from inside an hc terminal wraps the text in `<hc from>` tags,
so pi's command parser never sees a `/command`: the model may still act on a wrapped
`/skill:` by reading the skill itself, but `/quit`, `/compact` and `/model` do nothing. Send every pi command (`/skill:<name> …`,
`/compact`, `/model`, `/quit`) with `~/.agents/skills/workflow/bin/pi-send.sh <name> "<text>"`,
which sends it bare. Plain prompts, briefs and events go through `hc send` as before. Skills
are invoked as `/skill:<name>`, never `/<name>`.

## Fleet directory layout

```
$FLEET_DIR/                       ~/.claude/fleets/<fleet-name>/
  LAWS.md                         copy of workflow/LAWS.md + per-run rulings appended
  BRIEF-common.md                 what every brief shares
  bin/event.sh                    copy of workflow/bin/event.sh (also compacts a lane at a boundary)
  bin/handoff.sh                  copy of workflow/bin/handoff.sh (a lane's own HANDOFF)
  bin/fleet-self.sh               copy of workflow/bin/fleet-self.sh (fleet identity from the hc terminal)
  bin/context-of.sh               copy of workflow/bin/context-of.sh (a lane's context tokens; event.sh + sweep)
  bin/compact-wait.sh             copy of workflow/bin/compact-wait.sh (detached idle-waiter event.sh launches)
  bin/respawn.sh                  copy of workflow/bin/respawn.sh (a lane succeeds itself; fleet-handoff calls it)
  bin/pi-ready.sh bin/pi-send.sh  copies of workflow/bin/ (respawn.sh and event.sh call these)
  tokens/<token>                  "<holder> <purpose> <ISO>"; standalone: ~/.claude/fleets/standalone-<YYYY-MM-DD>/tokens/
  ROSTER.md                       every live agent this fleet owns (see ROSTER contract)
  orchestrator/NAME HC_ADDR STATE.md HANDOFF.md log.md inbox/ inbox/done/
  dispatchers/<d>/BRIEF.md START.md STATE.md HANDOFF.md log.md drafts/ inbox/ inbox/done/
  dispatchers/<d>/workers/<w>/BRIEF.md log.md HANDOFF.md   (the brief's first line: `Parent: <d>`)
```

Every worktree is created and removed with `wt` (worktrunk): `wt switch` creates, `wt remove`
removes the worktree and deletes its branch together. No lane uses raw `git worktree`, the
orchestrator included. `wt` has no detached-worktree form, so a read-only review lane takes a
named branch at the PR head it never commits to and never pushes
(`wt -C "$PWD" switch -c review-<name> -b <PR head ref or sha>`); there is no raw-git exception.
The safety is the rule, not git: with `push.autoSetupRemote=true` a bare push would publish the
branch, so a review lane never pushes.

After a restart `$FLEET_DIR` can be empty, so `$FLEET_DIR/...` collapses to `/dispatchers/...`.
`ls ~/.claude/fleets/` before calling fleet state lost, then use absolute paths for `event.sh`,
drafts and prompt files. Worker scratch file names carry the issue id; the scratchpad is shared.

**ROSTER contract** — the fleet's answer to "is this mine?". One table, one row per live
agent the fleet spawned: `hc address | name | kind (orchestrator, dispatcher, worker, utility) |
parent | worktree | owns (PRs, issues) | started (ISO)`. Whoever spawns or tears down an agent
rewrites its row in the same turn; a row whose agent is gone is deleted, not struck out. A lane
adds a PR to its `owns` cell when it opens or adopts it.

**Ownership check** — before acting on a pane, PR or event that is not in your own ROSTER.md,
search the other fleets: `grep -l '<address or #PR>' ~/.claude/fleets/*/ROSTER.md`. A match in
another fleet means that fleet's orchestrator owns it: leave it alone and do not message it. No
match in any fleet means an orphan: put it on the user's board, never adopt it silently.

**STATE.md contract** — rewritten by its owner in the same turn as every event sent or
received; the crash-resume source. It is the present picture, rewritten in place, never
appended to. Dispatcher: space id, worktree path, current branch,
current issue + PR + PR state, queue remaining, worker roster (name, tab id, role, own-worktree
path), tokens held, last event sent + ack. Orchestrator: fleet name,
permission mode, dispatcher roster (name, space id, model), utility roster, tokens and
holders, queue, parked PRs. Every lane also keeps a required `## Decisions in force` section:
the rules, constraints and choices adopted during the run that live nowhere else — not in the
brief, a commit or a PR — one line each, rewritten in place like the rest of STATE.md. It is
what survives a compaction (the file summary carries it) and a handoff; a decision reasoned
about but never written there is lost when the transcript is dropped. `log.md` holds history;
grants and orders the parent sent are logged there. A HANDOFF.md lives only inside `$FLEET_DIR`; a successor resumes from the
folder (ROSTER.md, STATE.md, HANDOFF.md, the inbox), never from a file elsewhere.

The once-per-lane compaction state is NOT in STATE.md: the lane rewrites STATE.md every turn and
would reset an in-file flag, earning a second compaction. It is a sibling marker file,
`<lane-dir>/COMPACTED`, written by `bin/compact-wait.sh` after a real CompactionEntry and never
by the lane. `bin/event.sh` compacts a lane only when that marker is absent; the marker is the
sole record, so STATE.md carries no compaction flag. A successor deletes `COMPACTED` when it
takes over, so the fresh session can compact once in its own right.

**Inbox** — `bin/event.sh` writes `inbox/<ISO>-<child>.md` and prompts `EVENT <filename>` +
the five lines. The parent drains `inbox/` on every wake and moves handled files to
`inbox/done/`, so each event is processed once. After the 15-minute retry window an event
waits in `inbox/`; the sweep worker prompts `INBOX <n>` when the parent next idles (delay
bounded by one sweep interval).

## Names in herdr-app (hc)

Fleets run in herdr-app; the `herdr workspace|tab|agent` CLI belongs to the retired TUI. Three names, all set to the agent's name:
- **hc terminal name** (`hc run --name`): what `hc send|read|wait <name>` and `event.sh` address. Must be unique among live terminals.
- **Space** (sidebar): created by the `herdr.space=<id>` label on its first terminal. Unnamed spaces take their first terminal's folder name, so rename it at once with `herdr-app do space.rename --id <id> --name <name>`.
- **Tab**: created by the `herdr.tab=<id>` label. Unnamed tabs show a number, so rename with `herdr-app do tab.rename --id <id> --name <name>`.
Use stable ids `sp-<dispatcher>` and `tb-<agent>` so renames and closes need no lookup. Display names are for people: see "Sidebar layout" below. `herdr-app ls` shows spaces, tabs and terminals. A terminal without the herdr.* labels runs but is invisible in the window.
`hc run` has no `--env`; pass `FLEET_DIR` through `env` in argv. hc terminals do not inherit the shell's environment; anything a lane needs (a cloud profile, a token path) goes in its argv the same way.

**Fleet identity lives on the terminal, nowhere else.** `workflow/bin/fleet-self.sh` reads it and refuses a terminal that breaks any of these:
- argv contains `FLEET_DIR=<abs path>` under `~/.claude/fleets/<fleet-name>/`.
- label `fleet=<fleet-name>`, equal to that path's folder name. Set it on dispatchers and on workers.
- hc name equals the dispatcher or worker folder name, and is unique among live terminals. An orchestrator is `<fleet-name>-orchestrator`, never `orchestrator`: two fleets cannot share a name.
- dispatcher space `sp-<lane>`, tab `tb-<lane>`.
Do not write or trust a `.fleet` file in the worktree. It goes stale when a worktree is reused. Do not read `FLEET_DIR` from the shell.
Resume an existing pi session with `pi --session <path|id>` in the same shape.

## Sidebar layout (herdr-app)

The sidebar must read at a glance: one group per project, human names, no pile of spaces.
- **Nesting comes only from git.** herdr nests a worktree space under the space whose terminal
  sits in the same repo's main checkout. It has no hand-made folders. So each project gets one
  **parent space**, named for the project (`Acme`), whose first terminal runs in the repo's
  main checkout. The orchestrator, the runner and the stage (`sst dev`) are **tabs** of that
  parent. Each dispatcher keeps its own worktree space, which nests under the parent.
- **One space holds the main checkout: the parent.** Anything that must run in the main
  checkout (the orchestrator, a reader of `main`) is a tab of the parent, never a new space.
  A second space whose folder is the main checkout is a stray space: herdr nests every later
  worktree space under it, and the sidebar lies about who owns what. `fleet/SKILL.md` § 1 finds
  strays and § 9b closes them.
- **Utility workers are tabs, not spaces.** Give a utility worker the parent's `herdr.space`
  label instead of a `sp-<fleet>-utility` space.
- **The sweep worker's `$model`** is the lane model, overridden by the core pack's Worker
  model when its README names one, overridden by `sweep_model:` when the core pack names that
  (precedence `sweep_model:` > Worker model > lane model). The orchestrator records
  `sweep_model:` beside the lane model in `orchestrator/STATE.md` (`fleet` § 1) so a spawn that
  follows this section honours it.
- **A lane outside a git repo cannot nest.** It runs in a plain folder, so herdr shows it as a
  loose row. Give it a worktree, or make it a tab of the parent.
- **Display names are short and human.** Space and tab names fit about 12 characters in the
  narrow sidebar and name the work, not the issue: `Security audit`, `Bug fixes`, `Deal terms`,
  `Runner`, `Stage`. Never use the hc name (`d-bugfix`), an issue id, or the folder
  (`acme-platform.d-bugfix`, which herdr shows when a rename is missing). The
  orchestrator picks the name when it writes the brief and saves it in
  `dispatchers/<d>/LABEL`; every spawn and respawn reads it from there. The hc terminal
  name and the ids stay stable (`d-entropy`, `sp-d-entropy`): addresses never change on rename.
- **Rename after the lane is ready, then check.** A rename sent before herdr has the space
  is dropped without an error. Run it after `pi-ready.sh`, then confirm with
  `herdr-app ls | jq -r '.spaces[] | select(.id=="sp-<d>") | .name'`.
- **herdr cannot move a terminal between spaces.** Choose the space with the `herdr.space`
  label when you spawn; changing it later means restarting the lane.
- **Only touch your own fleet's spaces.** Another fleet's or a person's spaces are theirs;
  ask their orchestrator by `hc send`.
- Record the layout in `ROSTER.md` after any change.

## Dispatcher (run by the orchestrator)

Variables: `$MAIN` is the repo's main checkout (the orchestrator's cwd); `$d` the dispatcher's
name (`d-<work>`); `$branch` the branch the pack's convention gives the task (BRIEF-common);
`$model` the lane model in `orchestrator/STATE.md`.

```
json=$(wt -C "$MAIN" switch -c "$branch" -b origin/main --no-cd --format json)
path=$(jq -r .path <<<"$json"); action=$(jq -r .action <<<"$json")   # stop unless action is a creation; already_at means a worktree exists
(cd "$path" && hc run --bg --keep --name "$d" --no-parent --outlive-parent \
  --label "herdr.space=sp-$d" --label "herdr.tab=tb-$d" --label "fleet=$(basename "$FLEET_DIR")" \
  -- env "FLEET_DIR=$FLEET_DIR" pi --model "$model" --thinking low)
~/.agents/skills/workflow/bin/pi-ready.sh "$d" 60
label=$(cat "$FLEET_DIR/dispatchers/$d/LABEL")   # short human name, e.g. "Rate limiter"
herdr-app do space.rename --id "sp-$d" --name "$label"; herdr-app do tab.rename --id "tb-$d" --name "$label"
herdr-app ls | jq -r --arg id "sp-$d" '.spaces[] | select(.id==$id) | .name'   # must print $label
hc send "$d" "$(cat "$FLEET_DIR/dispatchers/$d/START.md")"
```
`START.md` says: "Read `$FLEET_DIR/dispatchers/<d>/BRIEF.md` and run `/skill:<dispatcher-skill>`."
Readiness is `pi-ready.sh`: it polls `hc get <name> --json | jq -r .status.state` until `idle`
(cap 60 s). That state is reported by herdr's own pi integration (`herdr-agent-state.ts` in
`~/.pi/agent/extensions/`, installed and updated by herdr); with it missing, every lane reads as
unknown and `pi-ready.sh` times out. `hc wait` is not a readiness check for pi: it can return at once (`reason: message`,
status null) or time out, and a prompt sent before pi reports idle is lost.
Label = dispatcher name (it outlives one issue). Bootstrap check first: every skill the brief
names exists on the worktree's ref, else inline the instructions.

## Worker (run by the dispatcher)

Variables: `$d` is your own name (the dispatcher's); `$name` the worker's (`w-<role>`); `$brief`
the path of the brief you wrote for it; `$model` the worker model (below).

```
space=$(hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["herdr.space"]')   # the dispatcher's own space
wdir="$FLEET_DIR/dispatchers/$d/workers/$name"; mkdir -p "$wdir"
{ echo "Parent: $d (events: $FLEET_DIR/bin/event.sh $d $name <file>)"; cat "$brief"; } > "$wdir/BRIEF.md"   # handoff.sh reads Parent:
hc run --bg --keep --name "$name" --no-parent --outlive-parent --cwd "$PWD" \
  --label "herdr.space=$space" --label "herdr.tab=tb-$name" --label "fleet=$(basename "$FLEET_DIR")" \
  -- env "FLEET_DIR=$FLEET_DIR" pi --model "$model" --thinking low
herdr-app do tab.rename --id "tb-$name" --name "$name"
~/.agents/skills/workflow/bin/pi-ready.sh "$name" 60 && hc send "$name" "$(cat "$wdir/BRIEF.md")"
```
The worker model is the lane's, or the cheaper worker model the core pack's README names for
mechanical work ("Worker model", optional). pi has no in-process delegation: a worker is always an hc pi terminal, and a one-shot task with no
follow-up can run headless as `pi -p --model "$model" --thinking low "<prompt>"`.
Briefs are files; long prompts do not survive shell quoting, and inline backticks run
substitution. The brief's final line is the delivery command, written out with the
dispatcher's name filled in: `$FLEET_DIR/bin/event.sh <dispatcher> <worker> <file>` (see
SKILL.md § 3, delivery rule).

## Own-worktree worker (stacked or parked)

New branch (stacked): `wt -C "$PWD" switch -c "$branch" -b "$base" --no-cd --format json`.
Existing branch (parked PR): `wt -C "$PWD" switch "$branch" --no-cd --format json`.
Then `.path` → the worker tab shape above with `--cwd "$path"`. Order for a parked PR: the
dispatcher switches its own checkout to the next branch first, then spawns.

## Utility workers (run by the orchestrator)

Utility workers are tabs of the project's parent space (§ Sidebar layout), never a space of
their own. Spawn each with the worker shape above from the orchestrator's own terminal:
`--cwd "$MAIN"`, the parent's `herdr.space` label (`hc get "$HC_TERMINAL_ID" --json | jq -r
'.labels["herdr.space"]'`), tab `tb-<name>`, then rename the tab to a short human name
(`Runner`, `Sweep`). Utility workers, like every lane, have `$FLEET_DIR` from their argv alone.
The runner worker exists only when the pack's `stage:` is `shared-machine` (workflow § 1b) and
gets a 5-minute beat for its cap poll; the sweep worker gets a 30-minute beat (§ Beats). Both
are policed like dispatchers.

## Beats (systemd user timers)

pi has no `/loop`. Every recurring prompt is a transient systemd user timer that types into
the lane's terminal. One per lane, named `fleet-<fleet>-<name>`, where `<fleet>` is the fleet
name minus a trailing `-fleet` (`acme-fleet` → `fleet-acme-d-bugfix`,
`fleet-acme-hb-work`):

```
systemd-run --user --unit "fleet-<fleet>-<name>" --on-calendar "*:0/5" \
  $HOME/.agents/skills/workflow/bin/beat.sh <name> "<beat prompt>"
```
pi steers a message typed mid-turn into the running turn (tested: a beat sent during a tool
call was answered inside that turn), so `beat.sh` sends only when the lane's hc status is
`idle` or `done` and otherwise skips to the next beat. `hc send --if idle` cannot do this,
because pi sits at `done` after every turn.
Cadence: runner `*:0/5` (cap poll), sweep `*:0/30`, each dispatcher `Mon..Fri 08..17:11,41`
(the work-hours beat, `workflow/SKILL.md` § 3). The beat prompt is the lane's skill command,
for example `/skill:workflow heartbeat`; a timer is not an hc terminal, so its `hc send` arrives
bare and pi runs the command. Record the unit in STATE.md. Timers are transient: they die on
reboot, so resume re-creates every missing one (`systemctl --user list-timers 'fleet-*'`).
Teardown stops the lane's unit: `systemctl --user stop fleet-<fleet>-<name>.timer`.

## Succession (any kind)

1. The lane writes its own handoff at its context limit: `$FLEET_DIR/bin/handoff.sh <lane> <judgement.md>` (`workflow/bin/handoff.sh`). It gathers the facts, writes `<kind-path>/HANDOFF.md`, and emits `HANDOFF <path>`. The parent waits for that event, then waits idle. The parent does not write the handoff.
2. A `/quit` sent while the agent is busy can be swallowed. Use `hc kill <name>`, then `hc rm <name>`.
3. Start the successor under the SAME `--name`, labels and cwd as the dispatcher block (fresh
   `pi`, no `--session`). Wait with
   `pi-ready.sh`, rename its space and tab to `dispatchers/<d>/LABEL` and check it, then prompt "Read `$FLEET_DIR/<kind-path>/` (STATE.md, HANDOFF.md) and continue."
4. Token files name the stable name, so nothing is rewritten; workers keep talking to `<name>`;
   the event retry covers the seconds the name is unbound.

Steps 2 to 4 are a script: `$FLEET_DIR/bin/respawn.sh <lane>` (`workflow/bin/respawn.sh`) does
them for any lane kind from the lane's hc record alone (argv, labels, cwd, name), refusing when
`fleet-self.sh` rejects the terminal, when `HANDOFF.md` is older than `STATE.md`, or when the
lane is the orchestrator. The lane runs it on itself from `/skill:fleet-handoff` after step 1;
it runs the kill-and-respawn in a detached process and returns at once, because a lane that kills
its own terminal would otherwise abort the script before the successor starts. `--dry-run` prints
the commands without changing anything. An orchestrator is the exception: a
person names its successor (`fleet` § 9b), and `respawn.sh` refuses it.
A dispatcher successor inherits its workers untouched. pi has no permission prompts; a pi child is blocked when its pane shows an extension dialog (it cannot be
prompted: emit BLOCKED-PROMPT to the user), or when it ends its turn (status `done`) on a
question instead of an event (answer it by prompt).

## Teardown (positive form)

- Worker: `/quit` (pi-send.sh), then `herdr-app do tab.close --id "tb-$name" --confirmed true`, on the dispatcher's delivery.
- Own-worktree: when its PR is MERGED, after `/quit` and tab close, `wt -C "$MAIN" remove "$branch" -D --foreground` (`-f` if dirty).
- Dispatcher: when its queue is empty and its last PR is MERGED — stop its beat timer, `/quit`,
  `herdr-app do space.close --id "sp-$d" --confirmed true`, `wt -C "$MAIN" remove "$branch" -D --foreground`. A branch that is not MERGED
  (abandoned or parked) is removed with `--no-delete-branch`, stays pushed, and gets a line in
  STATE.md and log.md saying why.
- Fleet: every `fleet-<fleet>-*` timer stopped, utility tabs closed, main checkout on `main` and clean; `$FLEET_DIR` stays
  as the record. Report what was removed and what was left.

