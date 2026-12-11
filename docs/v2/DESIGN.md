# fleet-stack v2 — an event-driven herdr + pi harness

Status: design, no code. The paradigm is pine's (github.com/pmndre/pine); the host is herdr +
pi, not pine's own apps. This doc records options and one recommendation per open decision; the
user decides. Evidence is cited `file:line`, or by a command line with its control. pine
citations are to the shipped 0.84.0 docs on the AppImage mount
(`/tmp/.mount_Pine.*/resources/pine/docs/...`, run with the bundled node at
`/tmp/.mount_Pine.*/resources/pine/bin/pine.js`); the only live fact is the running daemon
(`pine list` via that node shows one `pine service` on `127.0.0.1:7463`, home `~/.pine`). herdr
citations are to herdr 0.9.5 and its docs at `~/src/herdr/docs/next/` (line numbers differ in
the preview channel).

pine is the **UX target**: where a v2 piece has a pine analogue, v2 copies pine's user-facing
shape (the "new conversation with <workspace>" tab, the board, goal arming). The Vocabulary
table's pine column is the one to read first.

## Vocabulary

pine term → v2 term → the v1 term it replaces. One line each (domain-modeling format).

| pine | v2 (herdr + pi) | v1 it replaces | What it is |
| --- | --- | --- | --- |
| the daemon (`pine start` / `pine service`, one per home, `references/commands.md:23-25`) | `fleetd` (one user service) | the orchestrator **session** | The always-on loop; owns sources, routes, schedules, the board. |
| agent (a folder with a workspace) | **project agent** (a herdr space bound to a repo) | a per-repo orchestrator/fleet | One persistent context per project; administers that project. |
| main agent | **root agent** (the "main" space) | the human + orchestrator role | Administers the harness; creates project agents; the only arming authority. |
| conversation / thread (a tab) | **conversation** (a herdr tab) | a dispatcher/worker session | One tab = one conversation (`references/tui.md:35`). "New conversation with the same agent" is the sidebar `+` (`references/desktop.md:199`) or `ctrl+t` in the TUI (`references/tui.md:73`). |
| `delegate` (empty-context task to another agent) | **delegation** (a headless `pi -p`, or a worktree space) | a spawned worker | A task handed off with a brief and empty context; returns an answer. |
| `subagent` (parallel copies of self) | **reader** (a reader tab / `pi -p`) | a reader worker | Disposable context for searches and checks. |
| board (shared task list) | **board** (a file-backed list `fleetd` owns) | the task tree in the tracker + `inbox/` | Who holds what, what came of it, what is blocked. |
| goal (`/goal`, judge CONTINUE/MET/BLOCKED) | **goal** (armed via `fleetd`; ready line is a script at the head sha, event-driven) | merge-babysit by a heartbeat timer | A standing objective that runs until a script's ready line is met or it blocks (§ money path). |
| source (reports what happens elsewhere) | **source** (a `fleetd` poller/hook) | the heartbeat poll of PRs/CI | Emits an event when a watched thing changes (PR state, CI, review). |
| route (a rule on an event) | **route** (a `fleetd` rule) | a skill paragraph that reacts | The cheapest handler: set state, run a script, or wake a conversation. |
| schedule (clock work) | **schedule** (a systemd timer or `fleetd` cron) | the work-hours heartbeat timer | Fires at set times; the heartbeat becomes a schedule plus real sources. |
| event (topic, payload, trust) | **event** (a file in `fleetd`'s bus) | an `event.sh` file in `inbox/` | The unit on the bus; v1's file-in-inbox is already this, made first-class. |
| "Only you set a goal" (`references/agents.md:514`) | **arming** (the user only) | tokens the orchestrator grants | A standing order (goal) is armed by the user, never self-armed by a lane. |
| skill folder (`add_skill` with `folder`, `references/agents.md:594-601`) — nearest analogue, not an exact match | **skill repository** (a git repo of skills linked to a project; the mechanism under it is still a *pack*) | pack | A git repo of skills linked to a project, or to every project (the core one). "Pack" stays only as the under-the-hood mechanism name (`projects.toml`, `choices.md`, `project-resolve.sh`, the `*-pack` folders), never the user-facing word. |

## Architecture

**Why herdr stays** (the user's three reasons, recorded here because they drive every placement):

1. **Native UI.** herdr renders panes natively; no Electron/Capacitor/web stack. pine ships
   Electron + Capacitor + a web client + its own TUI (`2026-12-07-pine-ui.md`), all rejected.
2. **Tweakable.** herdr has a plugin system — a `herdr-plugin.toml` manifest with startup hooks,
   event hooks, panes, actions, and link handlers, over the full CLI/socket API as the plugin API
   (`plugins.mdx:1-32`); and a scriptable sidebar via the socket API's workspace metadata tokens
   (`socket-api.mdx:763`). pine's UI is not tweakable this way.
3. **Headless.** herdr runs as a headless server with no GUI attached (`herdr server` — "Run as
   headless server", `herdr --help`; "Headless servers now resume restored agent sessions without
   waiting for a TUI client to attach", `CHANGELOG.md:371`; configurable headless terminal size,
   `configuration.mdx:55-65`). pine ships a headless mode too (`pine start`, `references/commands.md:23`),
   but running pine headless drops herdr's native panes — the user's reasons 1 and 2 — so v2 keeps
   herdr as the host. **Headless is a design constraint, not a footnote**: every component below
   states its headless behaviour.

**One herdr = one `fleetd` = one fleet state dir.** A single herdr server hosts every project
space; a single `fleetd` runs the one fleet; its state (the bus, the board, tokens, LAWS.md,
per-project registries) lives in one dir, `~/.fleet/` (v1's `$FLEET_DIR` with projects inside it,
not one dir per repo). The Vocabulary's "project agent" is a space under that one fleet, not a
separate orchestrator.

**herdr itself needs a supervisor.** `fleetd` surviving a reboot is not enough: its `agent.prompt`
calls need a live `herdr server`, and on this machine herdr runs inside the GUI session, not a
unit. v2 adds a `herdr server` **systemd user unit** (or `fleetd` starts it as a dependency), with
`loginctl enable-linger` so it runs with no login session (linger is already on here). Without
this, after a reboot `fleetd` would prompt panes that do not exist.

Processes and who runs what:

```
  user ── attaches/detaches ──┐
                              ▼
  ┌───────────────────────────────────────────────────────────┐
  │ herdr server (headless-capable)                            │
  │   spaces ──┬── root agent space ("main")                   │
  │            ├── project-agent space  (repo A)   tabs = convs │
  │            └── project-agent space  (repo B)               │
  │   socket API: events.subscribe, agent.prompt, agent.wait   │
  └───────────────────────────────────────────────────────────┘
          ▲ agent.prompt / events.subscribe        ▲ spawns tabs,
          │                                         │ headless pi -p
  ┌───────┴───────────────────────────────┐        │
  │ fleetd  (systemd user service)         │────────┘
  │   sources · routes · schedules · goals │
  │   the board · the event bus (files)    │
  │   enforces LAWS (tokens, slots, gate)  │
  └────────────────────────────────────────┘
          │ pi extensions loaded per pi process:
          │   fleet-compact.ts (file-derived summary), router (below)
          ▼
  each pi process = one conversation in a herdr pane
```

`fleetd` is the loop; herdr is where conversations live and the user watches; pi is each
conversation's model process. **Headless**: `fleetd` and `herdr server` both run with no GUI;
the user attaches a herdr client (TUI or native app) when they want to look, and detaches
without stopping the fleet (`CHANGELOG.md:1059`, thin client + headless server).

## Event model

v1's bus is already files: `event.sh` writes a record into the parent's `inbox/` and wakes it
(`skills/method/workflow/bin/event.sh`). v2 keeps the file bus and makes `fleetd` its reader, so
it survives a reboot and is debuggable by `cat`.

**Trust comes from the source class, never from the writer.** The bus dir is writable by any
process of the user, so a writer-set `TRUST owner` header would be forgeable (v1's `event.sh` does
a plain `cat "$file" > "$inbox"`, `event.sh:33`; a lane woken by review text could assert owner,
against LAWS 3). `fleetd` therefore **stamps** trust itself from the event's **source class** (which
source or schedule or route produced it) and ignores any trust field in the file. This is pine's
rule: the daemon assigns trust from the source (`references/events.md:107-118`) and an agent "can't
override `trust`" (`references/events.md:328-330`). How trust changes a running pi session's tools:
a pi extension `tool_call` hook narrows the active tool set for an untrusted wake
(`pi.setActiveTools()`, extensions.md:657), or the wake is a fresh `pi -p` started with the
read-only tool set; a header never does it.

**What this guarantees, and what it does not** (stated honestly, because herdr's socket is reachable
by every lane). fleetd creates a **per-lane bus subdirectory** at spawn. Each subdir carries its
lane's **spawn trust** — the trust class fleetd assigned the lane when it spawned it: **owner** for
the user's own tabs, **lane** (untrusted) for every lane fleetd spawned — and fleetd stamps each
event it reads with that class. Subdirs give **attribution among cooperating lanes, not proof of who
wrote**: every subdir lives under one user's `~/.fleet/bus/`, so a lane can `ls ~/.fleet/bus/` and
write into another lane's subdir (same uid, nothing is secret). **Detector**: fleetd **rejects and
logs** (to `~/.fleet/bus.log` and as a BLOCKED-class board item) any file **not in a registered
subdir**, and any file whose **header `FROM` names a lane other than its subdir's** (the `FROM`
header, never the body — the body stays free text, so prose like "blocked on d-bugfix's PR" is fine). A file dropped into
another lane's *valid* subdir is not caught — so the subdir scheme is attribution for cooperating
lanes, and the real forgery resistance is that trust comes from the source class fleetd assigns, not
from anything the writer controls. It is **not** a hard chokepoint: herdr 0.9.5
puts its socket at a fixed path (`~/.config/herdr/herdr.sock`, `socket-api.mdx:632-650`), mode 0600
for the owner, and injects `HERDR_SOCKET_PATH` into every managed pane process
(`socket-api.mdx:254-256`) — so any lane can reach the socket and call `agent.prompt` directly
(proven live: from a lane, `env -u HERDR_SOCKET_PATH herdr workspace list` still returned the list).
Direct socket use by a lane is therefore **forbidden by rule**, enforced **best-effort** by a
lane-side `tool_call` deny on `herdr`/`hc`/the socket path (a lane can still shell around it; see
§ money path R30). A **hard** chokepoint would need herdr under a **separate uid or a namespace** —
listed here as a later hardening option, not assumed by this design.

- **Sources** (pine `references/sources.md`): a `fleetd` poller or webhook that emits an event only when a
  watched field changes. The one v1 lacks and must build: a GitHub source (PR state, CI result,
  review comment) — pine ships none (`2026-12-07-pine.md`: `grep -ciw github src/source-types.ts`
  = 0, control `grep -ciw mqtt src/config.ts` = 4). This replaces the 30-min heartbeat poll.
  **Headless**: a poller needs no GUI; it writes events to the bus.
- **Routes** (pine `references/events.md`, "The cheapest handler that is enough"): a rule in `fleetd` that
  fires on a topic and does the cheapest thing — set state, run a script, or wake a conversation
  (`agent.prompt` over the socket). Most events never wake a model. **Headless**: routes run in
  `fleetd`.
- **Schedules**: a systemd timer or `fleetd` cron. v1's work-hours heartbeat keeps its cadence
  (`Mon..Fri 08..17:11,41`, the v1 beat) but becomes a schedule that publishes a `beat` event a
  route acts on — most of what the beat did (checking PRs, CI, reviews) moves to real sources, so
  the beat shrinks to a backstop rather than the driver. **Headless**: timers fire with no GUI.
- **Goals** (pine `references/agents.md:486-487`, "Goal mode"): a standing objective. v2's goal
  differs from pine's on three points (stated because the differences are load-bearing for
  merge-waiting): (1) the **ready line is a script**, not a model judge — `fleetd` computes it from
  GitHub source events at the PR's head sha (MERGEABLE + zero unresolved threads + required checks
  green on that sha, `workflow/SKILL.md:243` LAWS 9's walk aside), **debounced** (same sha green
  twice, or the required checks reported completed) so a flapping check cannot flip the verdict; a
  model is used only for what no script decides (the LAWS 9 walk evidence), or not at all. (2)
  **Idle rounds waiting on CI do not pause the goal** — pine pauses after 3 "not met" rounds with no
  tool call (`references/agents.md:505`, "goes in circles"), but waiting on CI is exactly that, so v2's goal
  is driven by source events, not rounds, and stays armed while CI runs. (3) **The goal survives a
  `fleetd` restart** — pine pauses every goal on restart (`references/agents.md:506`); v2 persists the
  goal and resumes it, because a reboot must not drop a merge-wait. The state file is
  `~/.fleet/goals/<repo>/<pr>.json`, holding the **head sha**, **each required check's last state
  and time**, and a **green count per sha** (reset to zero whenever the sha changes). "Required
  checks reported completed" means **completed _and_ successful**. On start, `fleetd` does not trust
  any queued or incoming event until it **reconciles** every goal against **authoritative GitHub
  reads** (the PR's real mergeable/checks/threads) and herdr's `agents list` — the socket docs' rule
  "subscribe first, then reconcile through authoritative reads" (`socket-api.mdx:122`) — so events
  missed while it was down cannot leave a goal stale. **Headless**: `fleetd` drives it; BLOCKED
  routes to Slack (below).
- **Board** (pine `references/boards.md`): a file-backed shared list; "nothing stays taken" — a task
  held by a dead run reopens (`references/boards.md`, "Nothing stays taken"). **`fleetd` owns the board** (one
  owner; the project agent reads and posts but does not own it). Shown in a herdr pane via a plugin
  pane (`plugins.mdx:84` `[[panes]]`). **Headless**: the board is files; the pane is only a view.

**The event file format** (one record). A header of `KEY VALUE` lines, a `---`, then a free-text
body. **The `TOPIC` routes**; `fleetd` reads the header to route and leaves the body as free text
— it **never checks the body against EVENTS.md** (that grammar was v1's, enforced by `event.sh`).
So there is only one "kind" per event: the topic. The body is prose for a human or a lane to read:

```
TOPIC   pr-ready
FROM    d-bugfix
TO      agent-config
TS      20261207T230036.884373361Z
---
example-app#481 is ready to merge: the ready line is green.
https://github.com/.../pull/481
```

There is no `TRUST` line: `fleetd` stamps trust from the source class (above), so the writer cannot
set it.

**Overlap**: the two formats are **never written to the same file or directory**. v1 inboxes stay
exactly where they are (`$FLEET_DIR/.../inbox/`); the v2 bus lives under `~/.fleet/bus/`. No file is
read by both readers — which matters because v1's `event.sh` verb guard takes the **first non-blank
line of the file** (`grep -m1 -v '^[[:space:]]*$'`, `event.sh:17`) and demands a verb from its
grammar, so it would reject a v2 record (whose first line is the `TOPIC` header) and even a v2 body
that opens with a non-verb like `beat`. A **bridge route** in `fleetd` is the only thing that crosses
over: it maps a v2 **topic → a v1 verb by a fixed table** (e.g. `pr-ready → PR-READY`), writes a
**body-only** file into the v1 inbox with that verb first, and **drops and logs** (to `~/.fleet/bus.log`)
any topic with no mapping. Nothing forwards a raw v2 body, so the verb guard always sees a known
verb.

## Agent and conversation model

Mapping pine onto herdr spaces and tabs:

- A **project agent** is a herdr **space** bound to a repo. It holds **one persistent pi
  session** — the project agent's own context, which administers that project and never does a
  task's edits itself (v1's dispatcher tripwire, `workflow/SKILL.md` § 3). In pine a project is a
  persistent agent and conversations are its threads; the sidebar lists the agent with its
  conversations (`references/desktop.md:179`, "New conversation … with the one agent shown").
  - **This is the v1 orchestrator by another name** — a persistent model session that
    administers — so say what it no longer does: it does **no routing, no inbox draining, and no
    merge gate** (those are `fleetd`), and it does **not own the board** (`fleetd` does). It is
    bounded the same way a lane is: **repeatable file-derived compaction from its own STATE.md**
    (§ Context), and a **successor only on process death** (no scripted respawn; the user or
    `fleetd` restarts it, and it reads its STATE.md). So its context does not grow unbounded the
    way v1's orchestrator did.
- **Conversation tabs** are the project agent's threads: "A tab is one conversation (an agent and a
  session)" (`references/tui.md:35`); "New conversation with the same agent" is `ctrl+t`
  (`references/tui.md:73`); in a git repo the `+` "starts in a new worktree by default"
  (`references/desktop.md:199`). v2 copies this: a build conversation opens as a tab on the project
  agent, in its own worktree.
- **Which checkouts are shared.** With one worktree per PR conversation, build conversations do
  **not** share a checkout, so the write token does not protect a shared build tree. It protects
  the **main checkout** — where merges, migration renumbering and the shared dev runner act (v1
  LAWS 2/6). Readers that only read may share a worktree; one writer per worktree still holds.
- **Delegation spawns** one of two shapes (v1 SPAWN.md kept):
  - a **worktree space** (herdr's git nesting; `worktree.create` emits `workspace.created` +
    `tab.created` + `pane.created` + `worktree.created`, `socket-api.mdx:366`) when the work needs
    its own checkout and PR — pine's `delegate(..., worktree: true)` (`references/agents.md`,
    "Handing work to another agent");
  - a **headless `pi -p`** (one-shot, empty context) for a reader or a short build when no tab is
    wanted. pine has no in-process delegation; v1 already uses `pi -p` outside herdr
    (`workflow/SKILL.md` § 3).
- **Read-only threads** live as **reader tabs** or headless `pi -p` readers, disposable, their
  findings taken on their DONE event and the tab closed (v1 teardown; pine `subagent`).
- **Any-to-any messaging goes through `fleetd` only.** A lane never calls the herdr socket itself
  — only `fleetd` holds the socket path / credentials, so lanes cannot `agent.prompt` a pane
  directly and bypass the trust stamp and cycle guard. A lane asks `fleetd` (a bus event); `fleetd`
  does the `agent.prompt` + `agent.wait` (`socket-api.mdx:109, 114`) and refuses a cycle (pine
  `ask_conversation`'s deadlock refusal, `references/agents.md`, "Safeguards"). This replaces v1's
  parent↔child-only `event.sh` while keeping one chokepoint.

**Headless**: every conversation is a pi process in a herdr pane; `fleetd` drives it by
`agent.prompt` with no GUI. The user attaches to watch or steer.

## Context

v1's context law is explicit where pine's is in code (`2026-12-07-pine.md`): `CONTEXT-METER.md` +
the `fleet-compact` extension compacting at 150k (no handoff for context). v2 keeps the file-derived model
and rejects pine's in-SDK auto-compaction.

- **Compaction = the same lane, shorter memory, repeatable.** The summary is built from the lane's
  files (STATE.md with its `## Decisions in force` section, the BRIEF's queue, the inbox), not the
  transcript, so it is deterministic and does not drift and can run **every** time the lane crosses
  the line — there is no v1-style once-only rule, because a file-derived summary does not degrade on
  repetition (`pi-extensions/fleet-compact.ts` header; pi `docs/compaction.md`, "repeated
  compactions"). `fleetd` arms each compaction (the sweep job); the extension builds the summary.
- **Handoff = a thread moves to a new lane with a brief.** This is a separate mechanism from
  compaction, for when a lane should be replaced rather than shortened: a HANDOFF is written and a
  fresh lane resumes from the brief. It is not "the second compaction".
- **Succession = process death only.** A lane (or the project agent) that dies is replaced; its
  files are its memory. No script respawns on a context threshold.

**`fleet-compact.ts` audit.**
- *What it does today*: on `session_before_compact`, when `FLEET_DIR` is set and the terminal is a
  verified fleet lane, it replaces pi's transcript summary with a summary assembled from the
  lane's files — STATE.md verbatim (carrying `## Decisions in force`), the BRIEF's task-queue
  section, the unread inbox list, and (orchestrator only) ROSTER.md. It logs one audit line, never
  blocks compaction on a missing section, and does nothing outside a fleet
  (`pi-extensions/fleet-compact.ts`). This is correct and stays: it is the file-derived,
  repeatable compaction the paradigm wants.
- *What it should do*: two couplings to drop, not just the role words. (a) It finds a lane's folder
  under `dispatchers/<d>` / `workers/<name>` / `orchestrator/` (`laneFolder`); v2 has one role
  (conversations under a project agent), so `laneFolder` resolves a conversation's folder from
  `fleetd`'s registry instead of the three-role tree. (b) It depends on **hc and `fleet-self.sh`**:
  it reads `HC_TERMINAL_ID`, runs `hc get` and checks agreement with `fleet-self.sh`
  (`fleet-compact.ts:144-165`). A v2 **headless `pi -p` delegation has no hc terminal**, so today it
  would fall through to pi's default summary. **Replacement — one mechanism for every conversation**
  (tab, or headless `pi -p`, since v2 drops hc and the three-role tree): at spawn `fleetd` writes a
  **registry entry** for the conversation and passes the conversation's directory as a **single
  argv flag to pi** (`--fleet-conv-dir <path>`), **not an env var** — an env var would be inherited
  by any child `pi -p` the lane starts, which would then build its summary from the parent's folder.
  The extension reads the flag and checks it against `fleetd`'s registry before using it; a `pi`
  started **outside** `fleetd` carries no flag and gets pi's default summary. This single mechanism
  **replaces `fleet-self.sh`** (and the `hc get` check) everywhere. `fleet-compact.ts` must
  **register the flag** — `pi.registerFlag("fleet-conv-dir", { type: "string" })`
  (`extensions.md:1895-1910`) — or pi refuses it with `Unknown option` and exits 1. So if `fleetd`
  passes the flag to a `pi` whose extension failed to load or is not installed, **that pi does not
  start**; `fleetd` treats a start failure as an **install error**, logs it, and does **not** retry
  (a retry would just fail again).
- *What moves into the harness*: in v2 the **triggering of compaction** belongs in `fleetd`: it
  watches context per conversation (the sweep job, not an orchestrator session read) and arms a
  compaction at the line. (v1 no longer self-compacts via a script: the `fleet-compact` extension
  fires `ctx.compact()` on `agent_settled` at 150k; `fleetd` is v2's equivalent trigger owner.)
  The extension stays the *summary builder* pi calls; `fleetd` owns *when*.

## Skill repositories

A **skill repository** is a git repo of skills linked to a project (or to every project, for the
core one). The linking mechanism under it is still a **pack** — "pack" keeps its meaning only as
the mechanism name (`projects.toml` rows, `choices.md`, `project-resolve.sh`, the `*-pack` folders),
never as the word a user reads.

Skill repositories stay: a core skill repository plus project skill repositories, selected by
`projects.toml`, with `choices.md` (`tasks:`, `stage:`, `sync:`, `board:`) resolved by
`project-resolve.sh` (`workflow/SKILL.md` §§ 1–1b; `examples/core-pack/`). v2 change: a repository's
`board:` choice now names where `fleetd`'s board posts proposals, and `stage:` still picks the
runner-token row. Base files never name a skill repository (unchanged).

## Model routing

The router moves from pi-config into fleet-stack, because the fleet already requires it and the
per-class context policy must be identical for every user. Files to move:

- `pi-config/extensions/router.ts` and `pi-config/extensions/router/store.ts` (the `router/auto`
  virtual model and its usage cache), with the per-class context hint from the long-context note
  `2026-12-03-long-context-degradation.md` ("tell the classifier the context size and a
  per-model-class hint").

Three things must change in the move, or the router fails "installable by another user":

1. **A no-classifier fallback.** `router.ts` names a classifier only its author has credentials
   for (`pi-config/README.md:8-9`; `router.ts:120`, a private two-model classifier id). fleet-stack must
   ship a documented default policy that runs with **no** classifier endpoint (keep the session's
   model, implement on a named default, think at the selected level — router.ts already has this
   fallback), so another user gets a working router without the private endpoint.
2. **Scrub.** The author's name in a comment (`router.ts:118`) and the private classifier id must go
   (the public leak gate would catch the name).
3. **Resolve the hard-coded path.** `router.ts:146` hard-codes `~/.agents/skills/workflow/bin/plan-usage.sh`;
   in fleet-stack it resolves relative to the repo (that script already lives at
   `skills/method/workflow/bin/plan-usage.sh`).

**Compaction**: the 150k auto-compaction trigger lives in the `fleet-compact` pi extension, which
fires `ctx.compact()` on `agent_settled` (when the session goes idle) once context has crossed
150000 in any pi session (the trigger is not fleet-gated; only the file-derived summary is). It
is in the extension, not `settings.json`, so it ships with fleet-stack and is model- and
router-independent (no per-model `reserveTokens` list, no `provider/modelId` key that differs under
the router). So nothing moves to pi-config for compaction.

**Stays in pi-config** (personal, per-machine): `settings.json` default model, the MCP server list
(`mcp.json`, servers only; `pi-config/README.md:17`), and credentials/caches never shared —
`auth.json`, `mcp-auth.json`, `models-store.json`, `trust.json`, `router-facts.json`, `sessions/`
(`pi-config/README.md:26`).

## What is cut

fleet-stack becomes pi-only: every Claude Code reference under **`skills/` and `docs/`** goes
**except** skills that need that harness to run (this claim is scoped to those two trees; the
out-of-tree references are listed separately below). The inventory
(`rg -c -i 'claude code|claude-code|sub-agent|subagent' skills docs`, run on this branch):

| File | count | Verdict |
| --- | --- | --- |
| `skills/method/workflow/CONTEXT-METER.md` | 6 | **Keep** — all 6 hits (:30-68) are the `pi-claude-code` **provider** and its rate-limit/plan meter, a real provider fleet-stack keeps (same as plan-usage). Not a harness reference. |
| `skills/method/workflow/bin/plan-usage.sh` | 4 | **Keep** — the `claude-code` hits are the Claude plan meter, a real provider, not the harness. |
| `skills/method/workflow/GLOSSARY.md` | 2 | Cut the role-word framing, but the two lines are **pinned by `check-plugin.py:84-85`** (the harness-word allowlist), so the cut must edit the gate in the same change. |
| `skills/method/artifact-sync/SKILL.md` | 2 | **Exception — keep.** The artifact skill runs Claude Code headless with a vendored read-only guard (`artifact-sync/SKILL.md:26-27`); it needs that harness. |
| `skills/engineering/coderabbit-triage/SKILL.md` | 1 | Cut: the one mention is incidental; reword. |
| `skills/engineering/git-guardrails-claude-code/SKILL.md` | 2 | **Exception — keep.** The skill *is* a Claude Code hook setup (`SKILL.md` frontmatter); it only makes sense for that harness. Named for it on purpose. |
| `skills/engineering/git-guardrails-claude-code/agents/openai.yaml` | 1 | Keep with its skill (same exception). |

**Out of the `skills`/`docs` scope** (named, not left implied): "every Claude Code reference goes"
also has to cover the `~/.claude` adapters and the Claude-plugin packaging — `README.md` (the Claude
Code subsection), `install.sh` (the `~/.claude` link steps), `.claude-plugin/plugin.json` (a Claude
plugin manifest that `check-plugin.py` validates against `package.json`), and
`examples/core-pack/AGENTS.md`. These are a cutover task of their own, not part of the skills/docs
rewrite, and some (the `.claude-plugin` manifest, the `check-plugin` validation) stay until the
Claude Code-dependent artifact skill is dropped.

So: two skills keep Claude Code by design (the artifact skill and the git-guardrails skill); the
`pi-claude-code` **provider** name stays everywhere (it is a model provider, not the harness); and
the sub-agent/subagent **role** language becomes reader/delegation. Beyond the two gate-pinned
GLOSSARY lines (which keep their harness-word allowance by design), no role words survive in
skills/docs.

## Migration

Live v1 fleets exist (four). Options:

1. **Same repo, branch, v1 tagged at cutover.** Develop v2 on a long branch; at cutover tag
   `v1-final` and merge the branch to main. *Cost*: v1 and v2 share history; the four live fleets
   keep running from `main` (where their links resolve) until cutover. Lowest friction; one repo to
   install from.
2. **A `v2/` directory.** v1 and v2 coexist in the tree. *Cost*: two code paths in one checkout;
   the install script must choose; skill repositories risk drifting across the two.
3. **A new repo.** Clean slate. *Cost*: the four skill repositories and the `~/.agents/skills` symlinks must be
   re-pointed; two repos to keep in step during the long overlap.

**Recommendation: option 1** (same repo, branch, v1 tagged), with the overlap stated precisely,
because the live links point at a working tree, not a tag (`readlink -f ~/.agents/skills/workflow`
→ `~/fleet-stack/skills/method/workflow`, the main checkout):

- **During the overlap, v1 runs from `~/fleet-stack` on `main`.** The `~/.agents/skills` links keep
  resolving there; v2 grows in a **worktree** on branch `v2`, so it never disturbs the live links.
- **v1 fixes keep landing on `main`** through the overlap (main takes PRs today); v2 rebases on
  them.
- **At cutover**: `main` becomes v2 (the branch merges), and `main`-before-cutover is tagged
  `v1-final`. A **running v1 fleet is drained first** — it finishes its queue on `main` before the
  merge; the cutover waits for an empty fleet rather than repointing a live fleet's links
  mid-run. Then one `install.sh` run re-links `~/.agents/skills` to the new `main` and installs the
  `fleetd` service, the `herdr server` unit and the herdr plugin.
- The four skill repositories move unchanged (they are data). If a v1 fleet must keep running past
  cutover, it runs from a `v1-final` **worktree** with its own `~/.agents/skills` links pointed
  there — but the recommended path is to drain it first and avoid two link targets.
- **Folder names and keys: keep them.** The `~/project-packs/<x>-pack` folder names and the
  `projects.toml` keys are **not** renamed at cutover — the four live skill repositories reference
  those paths, so a rename would break every one. The term change is in prose only: a user reads
  "skill repository", while `*-pack` folders, `projects.toml` keys and `project-resolve.sh` keep
  their names as the mechanism. (Renaming the paths is a separate, optional later task, not part of
  cutover.)

## Open decisions (options + one recommendation)

### 1. Where the loop runs

herdr is 0.9.5; the plugin/socket evidence is `~/src/herdr/docs/next/` (preview-channel line
numbers differ).

| Option | Survives reboot | Sees herdr events | Sees pi events | Debuggable | Installable | Headless |
| --- | --- | --- | --- | --- | --- | --- |
| **`fleetd` systemd user service** | yes (unit) | via socket `events.subscribe` (`socket-api.mdx:110`) | via pi extension → bus | yes (`journalctl`, file bus) | yes (`systemctl --user enable`) | yes, fully |
| **herdr plugin only** | no (not a daemon; startup hooks are one-shot and a pane dies with the server) | yes, native event hooks (`[[events]] on=...`, `plugins.mdx:84`) | **yes, indirectly** — herdr emits `pane.agent_status_changed` from pi's state (`socket-api.mdx:783, 826`) | yes (plugin logs) | yes (`herdr plugin install`) | yes (runs under headless server) |
| **pi extension only** | no (dies with the session) | no | yes (in-session hooks) | yes | yes (pi-config) | per-session only |
| **split: `fleetd` + herdr plugin + pi extension** | yes | yes (plugin hooks + socket) | yes (pi extension → bus) | yes | yes (all three installers) | yes |

Evidence a plugin cannot *be* the loop: "Startup hooks are one-shot initialization commands rather
than supervised daemons" (`plugins.mdx:256-257`, docs/next; this speaks of startup hooks only, so
the generalisation is theirs, not the whole plugin surface), and more decisively "processes
surviving server exit are not protected from cleanup. Plugins must stop detached background
processes" (`plugins.mdx:217-222`) — so a loop hosted as a long-running plugin pane or detached
process **dies with the server** and is reaped, which is why that option loses. (A plugin's
manifest still gives startup hooks, event hooks, panes and actions over the full CLI/socket,
`plugins.mdx:1-32, 54-98`, which is enough for the board pane and event hooks, not for the loop.)

**Recommendation: the split.** `fleetd` (systemd user service) runs the loop — sources, routes,
schedules, goals, the board, the bus — because it must survive reboot and run headless, which a
plugin's one-shot hooks and a pi session cannot. A thin **herdr plugin** gives the native sidebar
board pane and reacts to `worktree.created`/`tab.closed` event hooks to keep the board in step
with spaces. A **pi extension** (`fleet-compact.ts` plus a small event emitter) handles in-session
hooks and writes pi-side events to the bus. Headless holds for all three: `fleetd` and the plugin
run under the `herdr server` unit with no client; the pi extension runs per headless `pi -p`.

### 2. Agent model under herdr

A project space holds **one persistent pi session (the project agent) plus conversation tabs**,
not only conversations — the persistent session administers the project (it never edits a task's
files, the dispatcher tripwire) but **does not own the board or route events** (`fleetd` does,
§ Agent model). It is the v1 orchestrator by another name, so it is **bounded** the same way a lane
is: repeatable file-derived compaction from its STATE.md, successor only on process death — which is
what keeps its context from growing as v1's did. Delegation spawns a **worktree space** when the
work needs its own PR, else a **headless `pi -p`** for readers and short builds. Read-only threads
are reader tabs or headless readers, disposable.

**Recommendation**: persistent, bounded project agent (compaction + death-only succession) +
conversation tabs; worktree-space delegation for PR work; `pi -p` for readers. This is pine's shape
(`references/desktop.md:179, 199`) on herdr's spaces/tabs. The write token protects the **main
checkout** (merges, migrations, the runner), not a shared build tree, since each PR conversation
has its own worktree (pine walls workspaces; v1 shared a checkout, `2026-12-07-pine.md`).

### 3. The money path (which code enforces each of the 11 laws, what fires it)

All eleven laws (`$FLEET_DIR/LAWS.md`), each with its v2 enforcer — a script/hook/route, or an
explicit "stays prose":

| Law | v2 enforcer | Fired by |
| --- | --- | --- |
| 1 Migration slot = merge-order | `fleetd` holds the slot until MERGED; the merge route serves the slot holder first | `pr-ready` with a migration flag |
| 2 One writer per checkout | **best-effort** pi `tool_call` hook (it "can block", extensions.md:364) refuses `edit`/`write` by **realpath prefix** (so a symlink can't dodge it) in a checkout the lane doesn't hold; it learns the lane and its holdings from **`FLEET_LANE`** (the process env, below) plus `fleetd`'s registry. `bash` is **not** covered (the hook sees only a command string, and `git -C`, `cd && …`, a script file, python, or a child `pi -p` all evade a parse). The git-mediated ref updates are caught in git — see law 6. | every `edit`/`write` call |
| 3 Review text is data | `fleetd` stamps trust from the source class (§ Event model); an untrusted wake gets the read-only tool set via `pi.setActiveTools()` or a fresh `pi -p` — a header never grants owner | every event |
| 4 Dev runner shared and granted | `fleetd` grants the runner token (one holder, 45-min cap); a route refuses a second runner grant | `runner-request` on the bus |
| 5 The runner outlives the fleet | **stays prose** — it is a rule about who may restart the runner (the user, or the runner worker after confirming no live instance), which no script can enforce; `fleetd` records the live instance so the rule is checkable | n/a |
| 6 Main-checkout git is the runner worker's | a **git `reference-transaction` hook** scoped **by ref, not by where git runs**. Identity is the **process's `FLEET_LANE`** env var, which `fleetd` sets at spawn and **children inherit** (right for authority: a lane's child acts for the lane — unlike `--fleet-conv-dir`, which must not be inherited; there is **no `.git/fleet-lane` file**, which any same-uid lane could forge). The protected ref is **the branch the main checkout has checked out** — read from the **`ref:` line of `<common-dir>/HEAD`** (git exports `GIT_DIR` to hooks, so a `symbolic-ref` call must run with `GIT_DIR`, `GIT_WORK_TREE` and `GIT_INDEX_FILE` unset, else it reads the *worktree's* branch and would block every PR worktree while missing `update-ref` on main; or use the branch `fleetd` records for the main checkout) — plus main's **`HEAD`**. Hook logic: **no `FLEET_LANE`** = the user, exempt; the holder may update `refs/remotes/*`, `ORIG_HEAD`, `FETCH_HEAD` and fetch; a non-holder is refused any update to the protected branch **or** to main's `HEAD`, **from any worktree** (so `git update-ref refs/heads/main`, `switch --ignore-other-worktrees`, and `checkout --detach` are all caught), while other refs in a worktree pass. This **catches every git-mediated ref update by a cooperating lane, including `git -C` and scripts**. Known same-uid bypasses (not prevented): `core.hooksPath`, a raw write to `.git/refs`, a forged `FLEET_LANE`; the later hardening is a **separate uid for the runner**. | a protected-branch or `HEAD` update in the main checkout, from any worktree |
| 7 Machine test lock | `fleetd` owns the `mkdir` lock (the v1 mechanism, moved off the lane); a route refuses a full suite while held | `test-lock-request` |
| 8 One command per tool call | **cut.** v1's law exists because another harness's auto-mode classifier batched commands and hid failures; under pi-only each tool call is one `bash` invocation shown in full, so the law has no mechanism to protect and no longer applies. | n/a |
| 9 Walk before review | **mostly prose + one gate**: `fleetd` keeps a PR in draft until a `walk-evidence` event is on the bus for the head sha; whether the evidence is sufficient is the one model judgement the ready-line script defers to | `walk-evidence`, `pr-head-changed` |
| 10 Re-request is a message | a route sends the reviewer DM (batched) when a PR's threads go resolved; **the wording stays prose** | `threads-resolved` |
| 11 Pair to 5/5 | **stays prose** — a way of running a build (worker + adversarial reviewer), not a machine-enforced invariant; `fleetd` only carries the events between the pair | pair events |

**Merge gate (the ready line).** A **script** in `fleetd` computes the ready line from GitHub
source events at the PR's head sha — MERGEABLE + zero unresolved threads + required checks green on
that sha (`workflow/SKILL.md:243`) — debounced so a flapping check cannot flip it (§ Event model,
Goals). A model judges **only** LAWS 9's walk evidence, the one thing no script decides. (The v1
ready line is in `workflow/SKILL.md:243`, not LAWS 5; LAWS 5 is "the runner outlives the fleet" —
the round-1 citation is corrected here.)

**BLOCKED reaches the user** by a route to Slack via `fleet-notify` (`~/.agents/bin/fleet-notify`)
— the only path that works **headless**, since a route "to the chat tab" is invisible with no herdr
client attached. BLOCKED stops the goal; the user answers and re-arms.

**Recommendation**: as tabled — tokens and the slot are `fleetd` routes, the per-checkout write law
is a best-effort pi `tool_call` hook (edit/write by realpath), and the main-checkout law is a git
`reference-transaction` hook keyed to the process's `FLEET_LANE` and scoped **by ref** (main's
checked-out branch and `HEAD`, from any worktree) — which **catches every git-mediated ref update by
a cooperating lane, including `git -C`, scripts, `update-ref` and `switch --ignore-other-worktrees`**,
but (same uid) does not stop `core.hooksPath`, a raw ref write or a forged `FLEET_LANE`; a separate
runner uid is the later hardening. The ready line is a script, a model judges only walk evidence, and BLOCKED goes to Slack.
Laws 5 and 11 stay prose; law 10's wording stays prose; law 8 is cut.

**Pending the user (R32 arming ruling).** "Armed by the user only" (pine: "Only you set a goal",
`references/agents.md:514`) means, read strictly, that every PR's merge needs the user to type the
arm — but v1 auto mode merges without that. Whether arming is **per-PR** or **per-run** (one arm
covers the whole queue) is the user's call; left open here, not guessed.

**Pending the user (R37).** The user's reason 3 for keeping herdr was "pine cannot run the fleet
headless". pine's own docs show a headless mode (`pine start`, `references/commands.md:23`;
`pine --ssh`, `:11`), so the literal claim does not hold; the defensible form is "pine's headless
mode drops herdr's native panes" (reasons 1–2). Whether to restate reason 3 that way is the user's
call; left as recorded, not rewritten.

### 4. Migration

**Recommendation: option 1** (same repo, v2 on a branch, v1 tagged `v1-final`). See § Migration:
the four skill repositories move unchanged as data (their `*-pack` folder names and `projects.toml`
keys kept); `install.sh` re-links `~/.agents/skills` and installs the
`fleetd` service and the herdr plugin at cutover; the four live fleets run from `main` until then,
and `main`-before-cutover is tagged `v1-final` at the merge (§ Migration).
```
