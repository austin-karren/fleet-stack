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

pi compacts a lane at 150k tokens, then reloads and resumes it. The `fleet-compact` extension, on
`agent_settled` (when the session goes idle) once context has crossed 150000 (in any pi session,
not only a fleet lane — only the file-derived summary and the fleet resume prompt are fleet-scoped),
dispatches its own `/fleet-cycle` command: it compacts, and ONLY on a successful compaction reloads
the runtime (`ctx.reload()`) and resumes the lane from the new frame with a prompt that re-reads its
STATE.md, BRIEF task queue and inbox. pi finishes the compaction well before 200k (README §
Compaction has the mechanism and the arithmetic — it is the extension, not a `settings.json`
reserve, so it is model- and router-independent; `agent_settled` not `turn_end`, so the cycle runs
between tasks and never aborts a run). The reload means a lane always picks up the latest
plugin/skill code after a crossing. Lanes and orchestrators do **not** hand off for context — the
harness compacts, reloads and resumes them in place.

The `fleet-compact` extension makes that compaction summary come from the lane's files, not its
transcript, so what survives is the method's written record (`orchestrator/STATE.md`, the lane's
own STATE.md and judgement sections), not an iterative summary of a summary.

**Verify the cycle ran; never trust the dispatched command.** `/fleet-cycle` is a command the
extension *sends* itself, and a sent command is a request, not a result. When the sweep (or anyone)
checks whether a lane cycled, confirm it from the session file — a `CompactionEntry`, **a new
runtime** (a fresh `session_start` with `reason: reload`), and **no leftover `.fleet-cycle-*.json`
marker** in the session dir — not from the fact that the command was dispatched. A compaction that
landed but did not reload (a busy runtime deferring, a blocked reload) leaves the lane on its old
code, so "the next crossing picks up the new code" holds only when the reload actually happened.

**A hand cycle compacts only a lane over the line, and uses `/fleet-cycle`, never a raw
`/compact`.** A lane is over the line when `context-of.sh` reads at or above 150k. Every other
lane gets reload + resume only, never a compaction. `/fleet-cycle` handles a nothing-to-compact
lane cleanly (the R70 pin, without an error loop); a raw `/compact` surfaces pi's "Nothing to
compact (session too small)" as an hc `error` (the 2026-12 incident, #41). That is a failed
command, not a lane fault: a one-line nudge recovers the lane (t121 did).

**`/reload` has one exception to "nobody reloads a lane in the normal course": the one-time
post-merge cycle.** Sessions that predate a plugin merge cannot yet reload themselves to the new
code, so the orchestrator (or the user) sends `/reload` once to each of them. That hand cycle never
sends `/compact` below the line.

What the fleet still watches:

- **A lane past 200k is a failed compaction.** If the sweep reads a lane over 200k, the
  `fleet-compact` extension did not fire or the compaction did not land (the extension was not
  loaded in a pre-change session, a compaction call killed by a provider error). The sweep reports it as **BLOCKED to the user**, never a
  handoff — there is no second-compaction or handoff path to fall back to.
- **A continuously-busy lane compacts only when it next idles.** Because the trigger is on
  `agent_settled`, a lane kept busy with back-to-back prompts (hc-sent prompts join the running
  run, so the lane never settles) does not compact until it next goes idle; if it crosses 200k
  first the sweep reports it **BLOCKED** (the existing backstop).
- **A reloaded over-the-line lane compacts on its next settle.** A lane that loads the extension
  while already over the line (a human `/reload` or a restart — not the cycle's own reload, which
  only follows a compaction that already dropped it under the line) does not compact at reload:
  `/reload` is not a model turn, so `agent_settled` never fired. To compact an idle over-the-line
  lane now, send it a one-line prompt (the nudge): the turn ends, `agent_settled` fires, it cycles.
- **A 429 during the summary just retries.** A 429 (or other provider error) while the summary
  model runs fails that one compaction; the `fleet-compact` extension retries at the next
  `agent_settled` (`resetGuard` in `onError` and the `session_compact_failed` handler re-fire the
  trigger), so a failed summary never strands the lane and nothing hands off.
- A child stuck on a dialog it cannot answer (a pi extension dialog) cannot be prompted at all:
  BLOCKED-PROMPT to the user.
