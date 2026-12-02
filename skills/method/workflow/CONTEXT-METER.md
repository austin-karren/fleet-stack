# Context meter — a parent measures a child

Children cannot read their own meter reliably; parents measure from outside. Standalone
dispatchers and the orchestrator apply the same instrument to their own session id.

## Instrument (pi lanes)

1. Session file: the newest `~/.pi/agent/sessions/<slug>/*.jsonl` for the child's cwd
   (`hc get <name> --json | jq -r .cwd`), where `<slug>` is `-` + the cwd with every `/` turned into `-`, wrapped
   in `-` … `--` (`/home/a/x` → `--home-a-x--`). A lane started with `--session <path|id>` names it in its argv.
   The id is the part of the file name after `_`.
2. Last record with `type: "message"`, `message.role: "assistant"` and a `message.usage`.
3. context = `usage.input + usage.cacheRead + usage.cacheWrite`.
4. window and percent by `message.model`, as in step 5 of the claude instrument below.
5. Cross-check: the pane footer (`hc read <name> | tail -1`) prints `N%/1.0M`, pi's own reading.

## Instrument (legacy claude lanes)

1. Session id: `hc get <name> --json | jq -r ".argv|join(\" \")"` (the id after `--resume`), else the newest `~/.claude/projects/<cwd-slug>/*.jsonl` for its cwd.
2. Newest `~/.claude/projects/*/<id>.jsonl`.
3. Last record with `message.usage` and not `isSidechain: true`.
4. context = `input_tokens + cache_read_input_tokens + cache_creation_input_tokens`.
5. window by `message.model`: 1,000,000 for `claude-fable-5-1`, `claude-opus-5-5`, and any id carrying
   `[1m]` (the transcript drops the suffix, so never infer 200k from its absence); 200,000 otherwise.
   Any reading above 200k proves a 1M window. percent = context / window. Every fresh Claude Code turn here carries
   ~100k of system prompt, so a 200k window would read a just-spawned agent at 50 percent.

Transcript bytes are a labelled fallback only: they never shrink after compaction and include
tool output that never re-enters context.

## Plan usage (Claude subscription limit)

The sweep reads this on every pass. pi's `/session` and footer show tokens and context only, never the plan limit.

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
- The sweep runs on a **different model family** from the fleet, so a usage limit that stops the fleet
  does not stop the sweep. A frozen roster means: read panes for a usage-limit message, name the cause,
  and escalate with `herdr notification show … --sound request`, because the orchestrator may be
  limited too. One event per new condition; an unchanged condition repeats at most every 4 hours.
- **Usage-limit recovery:** if another model has quota, send each limited agent `/model <other-model>` (pi-send.sh), then a resume prompt.
  If the user switched accounts, relaunch each pi lane on its own session so it keeps its
  context: `hc kill <name>`, `hc rm <name>`, then the lane's spawn block with
  `pi --session <id> --provider claude-code --model "$model" --thinking low` (id from the pi
  instrument, step 1), `pi-ready.sh`, then the resume prompt. Legacy claude lanes use
  `workflow/bin/legacy/relogin.sh <agent> [model]`. Beat timers live outside the lane and survive the relaunch. The
  switch keeps the agent's context; nothing is respawned. Tokens stay with their holders.

## At 50 percent or more

The fixed per-turn overhead here is about 100k tokens. On a 200k-window model (sonnet watch loops) that is a
50 percent floor, so for those the trigger is **80 percent**; the 50 percent trigger applies to 1M-window agents.


- **Compact once** when the child is mid-task or a handoff would be lossy: send `/compact` (pi-send.sh)
  (it runs at the child's next idle) and set `compacted: true` in its STATE.md. A second time
  at the threshold means handoff.
- **Handoff** otherwise: the succession sequence in [`SPAWN.md`](SPAWN.md).
- A child stuck on a dialog it cannot answer (a pi extension dialog; a legacy claude permission
  prompt) cannot be prompted at all: BLOCKED-PROMPT to the user.
