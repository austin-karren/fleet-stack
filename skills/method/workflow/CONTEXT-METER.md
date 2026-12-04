# Context meter — a parent measures a child

Children cannot read their own meter reliably; parents measure from outside. Standalone
dispatchers and the orchestrator apply the same instrument to their own session id.

## Instrument (pi lanes)

1. Session file: run `bin/context-of.sh <lane>`, or follow the rule it uses. The folder is
   `~/.pi/agent/sessions/<slug>/` for the child's cwd (`hc get <name> --json | jq -r .cwd`),
   where `<slug>` is `-` + the cwd with every `/` turned into `-`, wrapped in `-` … `--`
   (`/home/a/x` → `--home-a-x--`). Inside it, the lane's OWN file is the one whose start
   timestamp is closest to, and not materially before, the terminal's hc `created_ms` — NOT the
   newest `*.jsonl`, because a dispatcher and its workers can share a cwd and the newest file is
   then a sibling's (that mistake read d-commissions at 61607 while it was truly at 530k). A lane
   started with `--session <path|id>` names its file in argv, which wins. Exit 1 (do not guess)
   when nothing matches.
2. Last record with `type: "message"`, `message.role: "assistant"` and a `message.usage`.
3. context = `usage.input + usage.cacheRead + usage.cacheWrite`.
4. window by `message.model`: the `context` column of `pi --list-models` for that id (1M for the
   current Claude ids; 200k for older ones). Any reading above 200k proves a 1M window.
   percent = context / window.
5. Cross-check: the pane footer (`hc read <name> | tail -1`) prints `N%/<window>`, pi's own reading.

Transcript bytes are a labelled fallback only: they never shrink after compaction and include
tool output that never re-enters context.

## Plan usage (Claude subscription limit)

The sweep reads this on every pass. pi's `/session` and footer show tokens and context only, never the plan limit.
The reading exists only when the Claude provider is `pi-claude-code` (its replies carry the diagnostic below);
with another provider `plan-usage.sh` exits 1, the sweep records "plan: unknown" once, and skips the RED check.

- Run `~/.agents/skills/workflow/bin/plan-usage.sh`. It prints one line, such as
  `5h 13% (resets Tue 21:20) | 7d 52% (resets Wed 15:00) | allowed | 0m ago`, and exits 2 on RED.
  `--json` also prints the raw record.
- Source: each pi assistant message on provider `claude-code` carries `message.diagnostics[]` with
  `type: "claude-code.rate-limit"`. Its `details` hold `status`, `rateLimitType`, `resetsAt` (unix s),
  `overageStatus`, `isUsingOverage` and `unifiedWindows.five_hour|seven_day.{utilization 0..1, resetsAt, status}`.
  The script takes the newest record, by its ms `timestamp`, across `~/.pi/agent/sessions/*/*.jsonl`.
  The trailing `Nm ago` is that record's age; a stale reading means no claude-code lane has replied since.
- **RED** to the orchestrator when five_hour >= 0.9, seven_day >= 0.9, or `status` != `allowed`.
  This follows the usage-limit rules below: one event per new condition, and a repeat at most every 4 hours.
- Overage is refused (`overageDisabledReason: member_zero_credit_limit`). pi-claude-code also stops a reply
  billed to usage credits unless `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS=1`, which the fleet never sets. So at
  100 percent the fleet stops; it never spends credits. Plan model switches and the 5h reset before then.

## When

- On every inbound event from that child.
- The sweep worker's 30-minute beat pass over every child, which also flags `agent_status`
  blocked (→ BLOCKED-PROMPT) and token age past cap.
- Never an orchestrator-internal timer or a Bash sleep loop; those died externally last run.
- The sweep runs the **lane model** like every lane (the core pack's "Worker model", when its
  README names one, applies to the sweep as mechanical reader work; `sweep_model:` overrides it
  when the pack names that). So a usage limit that stops the fleet also stops the sweep: a frozen
  roster is then detected by the next beat that *does* run — beats are systemd timers, which never
  stop — and a limited sweep is itself a frozen-roster signal for the orchestrator's heartbeat.
  Under a single-provider usage limit nothing in the fleet replies until the reset, so a frozen
  roster persists until then; the next beat re-detects it rather than clearing it.
  A frozen roster means: read panes for a usage-limit message, name the cause, and escalate to the
  user through the channel the pack's `comms` skill names (with none: the chat), because the
  orchestrator may be limited too. A user who wants a provider-independent watcher sets
  `sweep_model:` as an explicit core-pack README preference, never a skill default. One event per
  new condition; an unchanged condition repeats at most every 4 hours.
- **Usage-limit recovery:** if another model has quota, send each limited agent `/model <other-model>` (pi-send.sh), then a resume prompt.
  If the user switched accounts, relaunch each pi lane on its own session so it keeps its
  context: `hc kill <name>`, `hc rm <name>`, then the lane's spawn block with
  `pi --session <id> --provider claude-code --model "$model" --thinking low` (id from the pi
  instrument, step 1), `pi-ready.sh`, then the resume prompt. Beat timers live outside the lane and survive the relaunch. The
  switch keeps the agent's context; nothing is respawned. Tokens stay with their holders.

## At the line

The line is the `compact_at:` value the core pack's README `## Preferences` names (default
150000 tokens), cached once per fleet into `orchestrator/STATE.md`. A fresh turn carries a fixed
overhead (system prompt, tools, skills) that can reach 100k tokens, so the line is a token
count, not a percentage: on a 1M window 150k is early, on a 200k window it is most of the
budget. Set a lower `compact_at:` for a fleet of 200k-window lanes.

Context crosses the line at a **boundary event** — a verb that ends a unit of work (`MERGED`,
`PR-READY`, `NOTE`, `WALK`, `DONE`). `bin/event.sh` does this automatically after it sends such
a verb, reading the lane's context with `bin/context-of.sh`:

- **First crossing — compact once.** The `<lane-dir>/COMPACTED` marker is absent and the lane's
  context is over the line: event.sh launches a detached idle-waiter (`bin/compact-wait.sh`). A
  `/compact` sent to a busy pi lane **aborts its running tool call** — it does not wait for idle
  — and event.sh runs inside the sender's own tool call, so it must not send inline. The waiter
  polls until the lane is no longer `working`, sends one `/compact` (pi-send.sh), and writes the
  `COMPACTED` marker only after a real CompactionEntry lands in the session file (a compact can
  fail with "Nothing to compact", and the marker must not be written on a failed compact). The
  marker is a sibling file, not a flag in STATE.md: the lane rewrites STATE.md every turn and
  would reset an in-file flag, earning a second compaction (`SPAWN.md` § STATE.md contract). The
  `fleet-compact` extension makes that `/compact` summarise from the lane's files, not its
  transcript.
- **Second crossing — hand off, never compact again.** The `COMPACTED` marker already exists:
  event.sh sends nothing. A second compaction would summarise the first summary, and pi's
  summaries are iterative — each pass rewrites the previous one and the lane's beliefs drift
  invisibly (pi `docs/compaction.md` § "repeated compactions"). A fresh session from files is
  lossy only in what the method failed to write down, which is visible. So the second crossing
  is a handoff: the sweep's beat reports it, and the lane runs `/skill:fleet-handoff`, which
  writes its judgement, records HANDOFF.md, and respawns itself (`SPAWN.md` § Succession).
- A child stuck on a dialog it cannot answer (a pi extension dialog) cannot be prompted at all:
  BLOCKED-PROMPT to the user.
