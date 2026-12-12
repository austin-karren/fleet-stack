# fleet-stack

A method for running fleets of coding agents, written as skills any agent tool can read. One
orchestrator grants and relays; dispatchers run queues on worktrees; workers build, review and
walk. The skills say who may do what, in what words, and what counts as done.

fleet-stack holds the **method** only. Anything true of one machine or one repo lives in a
**pack**: your **core pack** (your rules, your personal skills, your tools) and one **project
pack** per repo (that repo's procedures and choices). Packs are private; fleet-stack links into
them and never reads them into git.

- [The method](#the-method): what a fleet is and why it is shaped this way
- [What runs it](#what-runs-it): the tools each part needs, and what they are interchangeable with
- [Install](#install): pi, Claude Code, or as a plain skills folder
- [Packs](#packs) and [One prompt away](#one-prompt-away): your core pack, a repo's pack, running a fleet
- [Add a skill](#add-a-skill)
- [Build your own](#build-your-own): a prompt that rebuilds the method on the tools you already use

## The method

Running several coding agents at once is mostly not an AI problem. The agents write code fine;
what breaks is everything around the commit: two agents editing the same file, four branches
racing a strict up-to-date policy, a UI change merging before anyone looked at it, five separate
pings about one batch of work. fleet-stack is one answer to that outer loop. It came out of a
year of running fleets on a production monorepo, and every rule in it is a bug that was paid for
once ([docs/METHOD.md § 12](docs/METHOD.md#12-what-running-it-taught)). It is one way to
work, not the way; the ideas below stand on their own whatever tools you run them on.

**Three kinds of agent, and one invariant.** An **orchestrator** (your own session, in the main
checkout) grants every permission, sends every message a person reads, and tears the fleet down.
It never edits code. A **dispatcher** owns a queue of tasks and one git worktree, one branch at a
time; it reviews and merges. **Workers** are tabs on the dispatcher's checkout: one builds (and
holds the write token), the others read, review pushed commits and watch CI. Parallelism is more
dispatchers, not more worktrees. The invariant is that the user has **one conversation**: however
many agents run, the orchestrator speaks for the run.

**Children speak only in events.** A child never asks its parent a question in its own pane; it
sends a five-line event (`PR-READY`, `MERGED`, `BLOCKED`, `DECISION`, ...). An event is a file
first, written into the parent's inbox, and a prompt second. The file is the record and the
prompt is only the doorbell, so a missed prompt loses nothing: the parent drains its inbox on
every wake. Every brief ends with the exact command that sends the event, because a worker that
only writes its report into its own pane leaves its parent waiting forever.

**Permission is a file.** A token is one line in `$FLEET_DIR/tokens/`: holder, purpose, time.
Only the granter creates it; an absent file is not an invitation. The write token serialises
edits, the merge token serialises the order PRs enter the merge queue, the migration slot makes
migration numbers merge-order positions, the runner token hands one shared dev stage to one
dispatcher at a time, and a `mkdir` lock keeps full test suites to one per machine.

**State lives in files, so any agent is disposable.** `~/.claude/fleets/<name>/` holds the laws,
briefs, tokens, inboxes, state and logs. pi (via the `fleet-compact` extension) compacts a lane
in place at 150k from those files; no lane hands off for context, and succession is a separate,
user-named act. Parents measure a child's context from outside, because children cannot read
their own meter reliably. This costs tokens: the method trades them for parallelism — many agents
each carrying their full context every turn — and for state that survives a dead agent, since the
files are written whether or not the agent lives. The fleet spends less of it by building the
compaction summary from those files rather than the transcript, so it is deterministic and does
not drift the way pi's iterative transcript summaries do.

**Heartbeats, not watchers.** Background watchers expire and prompts get lost, so every level
keeps a timer: the orchestrator drains its inbox and sweeps every open PR on a beat, each
dispatcher checks its own PRs and workers, and a sweep worker measures context and flags stuck
agents. A beat with nothing to say says nothing.

**Gates look different from progress.** A question for the human ends the turn red, at the top
only; prose status gets missed. Risk travels with the change: a high-risk diff waits for a
person however clerical the task, a flagged UI change ships as a draft, and undrafting is the
human's act. Every brief re-verifies its task's premise before building, because in the first
live run two of four tasks were already stale.

**Teardown is reported, not assumed.** A worker closes when its output is taken, a dispatcher
when its queue is empty and its last PR is merged, and the fleet reports what it removed *and*
what it left. Silent cleanup is indistinguishable from forgetting.

The long version, with the mechanics, the laws and what each run taught:
[docs/METHOD.md](docs/METHOD.md). In this repo the mechanics are `skills/method/fleet` and
`skills/method/workflow`, whose `GLOSSARY.md`, `EVENTS.md` and `LAWS.md` are the
one-word-per-concept vocabulary the agents hold each other to.

## What runs it

Each part of the method needs one tool, and each tool is a role another tool can fill. The
skills name the ones in the second column; the third says what has to be true of a substitute
(see [Build your own](#build-your-own)).

| Role | Shipped with | A substitute must |
| --- | --- | --- |
| **Harness**: the agent each lane runs | [pi](https://github.com/earendil-works/pi) (Claude Code untested) | read skills from a folder, take a prompt from a terminal, and expose its context usage |
| **Lane**: an agent run with its own context that returns a result | an `hc` pi terminal (or `pi -p --model <m> "<brief>"` for a one-shot) | map to the harness's own run-with-its-own-context mechanism (a Claude Code subagent or background agent, a Codex/OpenCode equivalent) — any way to run an agent with its own context that returns a result |
| **Multiplexer**: a terminal per lane that a script can start, name, send to and read | [herdr](https://github.com/herdrdev/herdr) with `hc` | name terminals, group them (spaces, tabs), `send`/`read` by name, and report each agent's state (working, idle, blocked): `pi-ready.sh` and `beat.sh` read it. herdr does this through the `herdr-agent-state.ts` extension it installs into pi; tmux or zellij needs a driver script that reports state the same way |
| **Plan meter**: how much of a subscription window is left | [pi-claude-code](https://github.com/earendil-works/pi-claude-code), whose replies carry a `claude-code.rate-limit` diagnostic | any reading `plan-usage.sh` can turn into two windows and a status; without one, the sweep skips the RED check and the fleet runs blind to the plan |
| **Worktrees**: one checkout per dispatcher | [worktrunk](https://github.com/max-sixty/worktrunk) (`wt`) | plain `git worktree` does the same; `wt` adds `--format json` for the new path |
| **Forge**: PRs, merges, checks, issues | [gh](https://github.com/cli/cli) | `glab` or an API client with the same verbs |
| **Task source**: where tasks and milestones live | GitHub issues, Linear (via its MCP server), or markdown files | any tracker with projects, milestones and tasks (`workflow` § 1c) |
| **Timers**: heartbeats | `systemd --user` (`systemd-run`) | cron, launchd, or any scheduler that can type a line into a terminal |
| **Remote link**: a URL the user opens from another device | [tailscale](https://github.com/tailscale/tailscale) (`tailscale serve`) | any tunnel or VPN that gives a local port an https URL |
| **Installer and gate** | `git`, `python3` 3.11+ (`tomllib`), `jq` for the fleet scripts | |
| Optional | `gum` for a nicer install prompt; `agent-browser` for screenshots; `claude` for `artifact-sync` | |

Which skills need which: `fleet`, `workflow`, `review`, `done` and the `fleet-*` lane skills
need the multiplexer and the fleet scripts (`workflow/bin/*`); `tailscale-serve`,
`visual-walkthrough` and `fleet-prototype` need the remote link; `visual-screenshots` and
`ui-pr-screenshots` need the forge; everything under `skills/engineering/` needs only a
harness and git.

The author's own pi setup (the model router, packages, MCP servers, theme) is published as
[pi-config](https://github.com/austin-karren/pi-config), marked experimental. Read it for the
full context of the harness behind this method; nothing in it is required beyond the two rows
above, and its router is a personal preference recorded in a core pack, not part of fleet-stack.

## Install

```
git clone https://github.com/austin-karren/fleet-stack ~/fleet-stack
~/fleet-stack/install.sh
```

One script, for every harness. It shows what it will link, asks once, and links every skill into
`~/.agents/skills` (the shared skills folder most agent tools read), `bin/` into `~/.agents/bin`,
then your core pack and each project pack from the registry `~/.agents/projects.toml` (a template
is written on the first run). Every entry is a symlink, so `git pull` is the update. A real file
at a destination is never replaced; links into these repos that no longer resolve are removed.

```
./install.sh --dry-run   # the plan, nothing changed
./install.sh --check     # verify this machine; exit 1 on any wrong, missing or stale link
./install.sh --yes       # no prompt
```

### pi

The installer also links `pi-extensions/fleet.ts` into `~/.pi/agent/extensions`, which gives pi
`/fleet-status` and `/fleet-pack`; edits to any skill or the extension are picked up with
`/reload`. A skill is invoked as `/skill:<name>`.

Without the installer, pi can load fleet-stack as a package:
`pi install https://github.com/austin-karren/fleet-stack`. That gives pi the skills and the two
commands, and links nothing into `~/.agents`, so the fleet scripts and packs are not there. Good
for reading the method or using the engineering skills; to run a fleet, use the installer. Do not
do both, or each skill loads twice.

### Compaction

The fleet relies on pi compacting a lane at ~150k tokens and finishing before 200k, so no lane or
orchestrator hands off for context. The `fleet-compact` pi extension (`pi-extensions/fleet-compact.ts`,
linked in by the installer) owns the whole **compact → reload → resume** cycle: on `agent_settled`
(when the session goes idle), in **any pi session** (the trigger is not fleet-gated), it reads
`ctx.getContextUsage()` and once context has crossed 150000 tokens it dispatches its own
`/fleet-cycle` command (via `pi.sendUserMessage("/fleet-cycle", { expandPromptTemplates: true })` —
only a command handler holds the `ExtensionCommandContext` that carries `ctx.reload()`). The command
runs the same pre-check and `ctx.compact()`, and **only on a successful compaction** persists a
cycle marker and calls `ctx.reload()`; the new runtime's `session_start` (`reason: "reload"`) reads
and clears the marker and sends the lane a resume prompt. Only the file-derived summary and the
fleet resume prompt are fleet-scoped; outside a fleet pi's default transcript summary runs and the
resume is a short "continue where you left off". It triggers on `agent_settled`, not `turn_end`:
compacting from `turn_end` fires mid tool-chain and aborts the lane's run, killing its boundary
event, whereas `agent_settled` is the final idle boundary, so the cycle runs between tasks and never
aborts a run. The guard resets after a compaction lands on *either* outcome: on success, so the
extension is not compact-once and a second crossing in the same lane fires again; on failure (e.g. a
429), so the lane retries on its next settle instead of growing to 200k. A failed or skipped
compaction (a 429, an abort, the R70 "nothing to compact" pin, the `nothingPrecedesKeepWindow` skip)
does **not** reload and does **not** persist the marker — no compaction, no reload, no resume.

**Reload decision.** The cycle reloads on *every* 150k crossing by default (Austin's ruling), so a
lane always runs the latest plugin/skill code after a crossing — **nobody reloads itself**, and a
human or the orchestrator never sends `/reload` to a lane to apply a compaction-code change; the
next crossing does it. The reload cost is ~0: the cached system-prompt prefix survives the reload
and the compaction already rewrote the summary and kept window, so the first turn after the cycle is
within measurement noise of a compact-without-reload turn (measured cacheRead 55,760 / cacheWrite
37,178 with the reload, vs 55,760 / 37,512 without). The decision point is left visible in the
`/fleet-cycle` handler so it can be revisited.

**Verify, never trust a sent command.** `/fleet-cycle` is a command the extension *sends* itself; a
sent command is a request, not a result. Confirm the cycle actually ran from the session file and
the lane's log (the `CompactionEntry`, the marker, the `session_start reason: reload` resume
message, the first post-resume turn, context dropping under the line), never from the fact that the
command was dispatched.

A lane that loads the extension while **already** over the line (via a human `/reload` or a restart
— not the cycle's own reload, which only follows a compaction that already dropped it under the line)
compacts on its **next settle**, not at reload — `/reload` is not a model turn, so `agent_settled`
has not fired. To cycle an idle over-the-line lane now, send it a one-line prompt (any short
message): the nudge ends a turn, `agent_settled` fires, and it cycles.

The rule is in the extension, not `settings.json`, on purpose. pi *does* let an extension trigger
compaction at a fixed threshold (`ctx.getContextUsage()` + `ctx.compact()`; see
`examples/extensions/trigger-compact.ts`), and putting it there means:

- it **ships with fleet-stack** — every install gets the 150k rule by installing the extension,
  with nothing to copy into a personal `settings.json`;
- it is **model- and router-independent** — a settings-based trigger needs
  `compaction.modelOverrides` with a `reserveTokens = contextWindow - 150000` entry per model,
  keyed by the *physical* `provider/modelId` the router picks; that list silently misses any
  model the router later chooses (a new lead, a step-up target) and fires late (at `window - 16384`)
  on it. A token count checked in the extension is the same on every model and window.

The arithmetic that keeps a run under 200k: the extension compacts when the lane settles idle with
context past 150000, so the peak is 150000 plus the work of the run whose settle crossed the line
(a run with a long tool chain can add more than a single read: the proof's crossing run was one
turn of 11 sequential reads and peaked at 151409, with compaction firing after settle at
tokensBefore 151420 and dropping to 48349), still under 200k in the tested runs. After compaction the context is the
`fleet-compact` file summary (small, built
from the lane's files, not its transcript) plus `keepRecentTokens` (pi's default 20k), far under
200k.

### Claude Code (untested)

The installer links `~/.claude/skills/<name>` to the same skills and `~/.claude/CLAUDE.md` to
your core pack's `AGENTS.md`. A skill is invoked as `/<name>`. The repo also carries a
`.claude-plugin/` manifest that `claude plugin validate .` accepts; the plugin install itself
has not been exercised, and the fleet scripts assume pi's terminal behaviour (`pi-send.sh`,
`pi-ready.sh`), so a Claude Code lane needs the [Build your own](#build-your-own) prompt to
swap those.

### Any other harness

Point it at `~/.agents/skills` (the Agent Skills convention: one folder per skill holding a
`SKILL.md`). The engineering skills work as is. The fleet skills assume the roles in [What runs
it](#what-runs-it); replace the shipped tool for each role with yours.

## Packs

The registry `~/.agents/projects.toml`:

```toml
[core]
pack = "~/my-pack"                              # any name; indexed as the core

[my-repo]
remote = "https://github.com/me/my-repo"        # matched against the checkout's origin
pack = "~/project-packs/my-repo-pack"           # by convention <repo>-pack
```

**Core pack.** Your layer on the method: `AGENTS.md` (rules for every agent on this machine),
`bin/` (your tools), `skills/` (your own skills, in any layout), and `skills/overlays/<name>/`
(your replacement for a fleet-stack skill of that name, with an `UPSTREAM.md` that links to the
original). `install.sh` links the core after fleet-stack: an overlay replaces, anything else with
a fleet-stack name is skipped and reported. A fleet reads the core's README once per start as
the user's standing preferences: the lane model, the review rule, the report shape (`fleet` § 1).
Template: [`examples/core-pack/`](examples/core-pack/).

**Project pack.** What a fleet needs to run one repo: `choices.md` (task source, stage, comms,
sync, board, permanent lanes), `facts.md` (generated), `PROJECT.md`, and `skills/` for that
repo's procedures. `workflow/bin/pack-check.sh <checkout>` scaffolds a missing pack and
refuses to spawn until every choice is filled. A pack skill is linked under its frontmatter
name, so a brief names it like any other skill.

## One prompt away

Paste these into your agent. Each one points at the script or template that does the work.

**Make my core pack**

> Read `~/fleet-stack/README.md` § Packs. Copy `~/fleet-stack/examples/core-pack` to
> `~/<name>-pack` (ask me for the name; it can be anything), `git init` it as a private repo,
> then add to `~/.agents/projects.toml` a `[core]` table whose one key is
> `pack = "~/<name>-pack"` (two lines, as in README § Packs). Ask me for my global rules and
> write them into its `AGENTS.md` (follow the `writing-for-agents` skill). Ask me which model
> my lanes should run and record it under Preferences in its README. Run
> `~/fleet-stack/install.sh --yes`, then `--check`, and show me the output.

**Make a pack for this repo**

> I just cloned this repo. Run `~/.agents/skills/workflow/bin/pack-check.sh "$PWD"`. If it says
> the remote is not registered, add a row to `~/.agents/projects.toml` named after the repo,
> with its origin URL and `pack = "~/project-packs/<repo>-pack"`, `git init` that directory as a
> private repo, and run the check again. It scaffolds the pack and lists the open choices in
> `choices.md`; ask me each one (the valid values are in the file and in `workflow/SKILL.md` § 1
> and § 1b), fill them, and re-run until it prints `ready`. Then `~/fleet-stack/install.sh --yes`.

**Run a fleet**

In the repo's main checkout, in your own session (it becomes the orchestrator):

- pi: `/skill:fleet <task ids…> --dispatcher workflow --auto`
- Claude Code: `/fleet <task ids…> --dispatcher workflow --auto`

`--auto` lets workers drive; `--manual` keeps a human in the loop for prototyping and design.
Leave it off and the skill classifies the batch and asks once.

## Add a skill

A skill is a folder holding a `SKILL.md` with `name` and `description` frontmatter. It goes in
`skills/method/` (the fleet method) or `skills/engineering/` (how code gets built), named after
its frontmatter `name`, listed in both manifests (`package.json` `pi.skills` and
`.claude-plugin/plugin.json`), then through the gate and the installer:

```
python3 scripts/check-plugin.py
./install.sh --yes
```

`check-plugin.py` fails on a manifest that disagrees with the tree, a frontmatter the harness
cannot parse, and any leak: Slack ids, tailnet hosts, email addresses, and every word in
`~/.config/fleet-stack/leak-words` (company, product and teammate names live there, one regex
per line, never in the repo). A skill that is true of one repo goes in that repo's pack; one
that is true of you goes in your core pack; only method ships here.

**Write one for me**

> Read `~/fleet-stack/README.md` § Add a skill and the `writing-for-agents` skill. I want a
> skill that <what it does and when an agent should reach for it>. Ask me where it belongs:
> fleet-stack `method/` or `engineering/` if it is true of any repo, my core pack if it is true
> of me, this repo's pack if it is true of this repo. Write its `SKILL.md` (frontmatter `name`
> matching the folder, a `description` that says when to use it, then the steps), add it to
> both manifests if it is in fleet-stack, run `python3 ~/fleet-stack/scripts/check-plugin.py`
> and `~/fleet-stack/install.sh --yes`, and show me the gate output and `ls -L
> ~/.agents/skills/<name>`.

## Build your own

The method does not depend on the tools it ships with. Each role in [What runs
it](#what-runs-it) is a seam: the skills touch the tool through a few scripts and spawn blocks,
and a substitute that meets the row's contract drops in. If you already run a different
harness, multiplexer, forge or tunnel, have your agent rebuild the method on them:

> Read `~/fleet-stack/README.md` in full, then under `~/fleet-stack/skills/method/`:
> `fleet/SKILL.md`, `workflow/SKILL.md`, `workflow/SPAWN.md`, `workflow/EVENTS.md`,
> `workflow/GLOSSARY.md` and every script in `workflow/bin/`. These describe a method (the
> orchestrator, dispatchers and workers; events as files; tokens; heartbeats; teardown) built on
> the tools in README § What runs it. For each role in that table, ask me which tool I use:
> harness, multiplexer, worktrees, forge, task source, timers, remote link. For every role
> where my answer differs from the shipped tool, list each place the skills and scripts touch it
> (the spawn blocks in SPAWN.md, `event.sh`'s send, `beat.sh`, `pi-ready.sh`, `pi-send.sh`,
> `fleet-self.sh`, CONTEXT-METER's instrument, the timer units in SPAWN.md § Beats), then write
> the replacement in my core pack as overlays (`skills/overlays/<name>/`, README § Packs) and
> replacement scripts in its `bin/`, so fleet-stack itself stays untouched and `git pull` keeps
> working. Keep the method's words (GLOSSARY.md) and the event grammar (EVENTS.md) exactly;
> only the tool calls change. Before you write anything, show me the list of touch points per
> role and the contract each replacement must meet, and wait for my go. After each replacement,
> prove it: start one terminal, send it a prompt, read it back, and send one event through
> `event.sh` into a scratch `$FLEET_DIR`, quoting the commands and exits.

The roles that are hardest to swap are the multiplexer (the method needs to start a terminal by
name, send to it and read it; `hc` does all three) and the harness (a lane must read skills from
a folder and expose its context usage for CONTEXT-METER). Everything else is a one-script change.

## Credits

Thirty-two of the skills are Matt Pocock's ([mattpocock/skills](https://github.com/mattpocock/skills),
MIT), pinned in `vendor/mattpocock/PIN` and updated with the `sync-mattpocock-skills` skill. The
rest are the fleet method. Third-party notices: [THIRD-PARTY.md](THIRD-PARTY.md). License: MIT.
