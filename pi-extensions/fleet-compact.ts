/**
 * Compaction — this extension owns compaction end to end: it both *triggers* compaction at 150k
 * (in any pi session) and *summarises* from a fleet lane's files (in a fleet).
 *
 * 1. Trigger (`agent_settled`): in ANY pi session, fire `ctx.compact()` once context has crossed
 *    150000 tokens and the session goes idle. This is the 150k auto-compaction rule, in the
 *    extension so it ships with fleet-stack and is model- and router-independent (no per-model
 *    reserve list, no provider/modelId key that differs under the router). It is on `agent_settled`,
 *    not `turn_end`: compacting from turn_end fires mid tool-chain and aborts the running run, which
 *    kills a fleet lane's FINISHED event. The trigger is NOT fleet-scoped (no FLEET_DIR gate); only
 *    the summary below is. It fires EVERY time the session crosses the line, not once: after a compaction
 *    lands (success or failure) the guard resets, so a second crossing fires again (success:
 *    onComplete + `session_compact`; failure: onError + `session_compact_failed` — the failure path
 *    doubles as a retry).
 * 2. Summarise (`session_before_compact`, fleet-only): when a fleet lane compacts — whether this extension
 *    triggered it or pi did — replace the transcript summary with one built from the lane's
 *    files (STATE.md, its BRIEF's task queue, its inbox). The method already writes a lane's
 *    living state to disk, so a file-derived summary is deterministic and does not drift the way
 *    pi's iterative transcript summaries do (pi `docs/compaction.md` § "repeated compactions").
 *    Outside a fleet this does nothing: pi's default summary runs.
 *
 * Shell work goes through pi.exec with argument arrays, never a shell string. Nothing runs in
 * the factory: no timers, no watchers. The agent_settled trigger is kept light (usage + a
 * previous-token guard + ctx.compact, no exec, no gate); the session_before_compact handler logs
 * the compaction when it lands.
 *
 * Install: this file is linked into ~/.pi/agent/extensions/ by install.sh at the repo root, and
 * is listed in package.json pi.extensions. Reload after an edit with /reload.
 */

import { existsSync, readdirSync, readFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import {
  getLatestCompactionEntry,
  sessionEntryToContextMessages,
  estimateTokens,
} from "@earendil-works/pi-coding-agent";

// The fleet's 150k auto-compaction line. The extension compacts when the lane settles idle
// (agent_settled) with context past 150000, so the peak before compaction is 150000 plus the work
// of the settling run (a run with a long tool chain adds more than one read; measured peak ~159166
// in the two-crossing proof), still under 200k; the file summary + keepRecentTokens (pi default
// 20k) land far under 200k after. (README § Compaction has the arithmetic.)
const COMPACT_AT = 150000;

// Token budget for the whole file-derived summary. STATE.md can be hundreds of KB on a long-running
// lane; embedding it whole made the compaction LAND over 150k, so every later compaction found
// nothing new to compact (R70/R71). We cap the summary to ~25000 tokens (~4 chars/token =
// ~100000 chars) so a lane with a 300KB+ STATE.md compacts to well under the line. The
// `## Decisions in force` section rides along in full regardless; only the rest of STATE.md (and
// the queue/roster) is truncated, with the full file left on disk.
const COMPACT_SUMMARY_BUDGET_CHARS = 100000;

// Inside a fleet when FLEET_DIR names a real directory. Gates only the file-derived summary
// (session_before_compact), whose source files exist only in a fleet; the 150k trigger is ungated.
function inFleet(): boolean {
  const fleetDir = process.env.FLEET_DIR;
  return !!fleetDir && existsSync(fleetDir);
}

// A compaction failure is PERMANENT for the current context shape when it was not aborted and the
// message says there is nothing to compact / the session is too small. That is terminal for a
// cacheRead-dominated context (a large non-compactable prompt or kept window): getContextUsage()
// reads over the line but the compactable transcript is tiny, so a retry just re-errors the lane.
// Anything else (an abort, a 429, any other message) is transient and should retry (R65).
function isPermanentCompactFailure(message: string | undefined | null, aborted: boolean): boolean {
  if (aborted) return false;
  return /nothing to compact|too small/i.test(message ?? "");
}

// pi's keepRecentTokens default (settings-defaults.js: compaction.keepRecentTokens = 20000). The
// compactor keeps roughly this many tokens of the most recent transcript and summarizes only what
// precedes them. We read the grounded value rather than hardcode a guess; if a stage ever overrode
// it this would be conservative-low, which only means we skip less often (safe).
const KEEP_RECENT_TOKENS = 20000;

// A CHEAP, DEFINITE-EMPTY pre-check: would a compaction be able to cut anything at all? pi's
// prepareCompaction summarizes only the entries BEFORE the newest non-empty compaction's retained
// tail and before the keep window; when a giant summary IS the recent bulk (R71's legacy lanes, or
// any cacheRead-dominated over-line lane) there is nothing before the keep window, pi returns
// undefined ("Nothing to compact"), and calling ctx.compact() makes pi SURFACE that as an error and
// set the hc terminal to state 'error'. Here we replicate only the emptiness test, read-only:
// everything after the newest compaction entry is the sole summarizable material (the summary is
// never re-summarized). If that tail fits within the keep window, nothing precedes it -> skip. We
// return true ONLY when confident nothing is compactable; any uncertainty (no compaction yet, can't
// read entries) returns false so ctx.compact() still runs and the R70 pin catches a real refusal.
function nothingPrecedesKeepWindow(ctxEntries: SessionEntry[]): boolean {
  const latest = getLatestCompactionEntry(ctxEntries);
  if (!latest) return false; // no compaction yet: a normal transcript, let compaction run
  const compIdx = ctxEntries.findIndex((e) => e === latest || e.id === latest.id);
  if (compIdx < 0) return false;
  let tailTokens = 0;
  for (let i = compIdx + 1; i < ctxEntries.length; i++) {
    for (const msg of sessionEntryToContextMessages(ctxEntries[i])) tailTokens += estimateTokens(msg);
  }
  return tailTokens <= KEEP_RECENT_TOKENS;
}

const home = homedir();
const here = dirname(fileURLToPath(import.meta.url));

// fleet-self.sh ships beside this file (a package install) and is also linked under ~/.agents.
function scriptPath(name: string): string {
  const candidates = [
    join(here, "..", "skills", "method", "workflow", "bin", name),
    join(home, ".agents", "skills", "workflow", "bin", name),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[1];
}

// hc is at ~/.local/bin/hc; fall back to the PATH name when it is elsewhere.
function hcBin(): string {
  const local = join(home, ".local", "bin", "hc");
  return existsSync(local) ? local : "hc";
}

function readOr(path: string, fallback: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fallback;
  }
}

// The task-queue section of a BRIEF.md: the first heading whose text mentions a queue, build or
// tasks, up to the next same-or-higher heading. Empty string when none matches.
function queueSection(brief: string): string {
  const lines = brief.split("\n");
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (start === -1) {
      if (/\b(queue|build|tasks?)\b/i.test(m[2])) {
        start = i;
        level = m[1].length;
      }
      continue;
    }
    if (m[1].length <= level) {
      return lines.slice(start, i).join("\n").trim();
    }
  }
  return start === -1 ? "" : lines.slice(start).join("\n").trim();
}

// Extract one Markdown section whose heading matches `headingRe`, from that heading up to the next
// same-or-higher-level heading. Empty string when the heading is not present.
function extractSection(text: string, headingRe: RegExp): string {
  const lines = text.split("\n");
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (start === -1) {
      if (headingRe.test(lines[i])) {
        start = i;
        level = m[1].length;
      }
      continue;
    }
    if (m[1].length <= level) return lines.slice(start, i).join("\n").trim();
  }
  return start === -1 ? "" : lines.slice(start).join("\n").trim();
}

function unreadInbox(dir: string): string[] {
  const inbox = join(dir, "inbox");
  if (!existsSync(inbox)) return [];
  try {
    return readdirSync(inbox)
      .filter((f) => f.endsWith(".md"))
      .sort();
  } catch {
    return [];
  }
}

// Find the lane's folder from its name: a dispatcher, a worker, a utility lane, or the orchestrator.
function laneFolder(fleetDir: string, lane: string): string | null {
  const disp = join(fleetDir, "dispatchers", lane);
  if (existsSync(disp)) return disp;
  const dispatchers = join(fleetDir, "dispatchers");
  if (existsSync(dispatchers)) {
    for (const d of readdirSync(dispatchers)) {
      const w = join(dispatchers, d, "workers", lane);
      if (existsSync(w)) return w;
    }
  }
  // Utility lanes live under utility/<sub>. The hc name is sometimes the sub verbatim
  // ("sweep" -> utility/sweep) and sometimes "<fleet>-<sub>" ("xmbuds-sweep" -> utility/sweep).
  // Try the name directly, then a utility sub that the name ends with as "-<sub>".
  const utility = join(fleetDir, "utility");
  if (existsSync(utility)) {
    const direct = join(utility, lane);
    if (existsSync(direct)) return direct;
    for (const sub of readdirSync(utility)) {
      if (lane === sub || lane.endsWith(`-${sub}`)) {
        const u = join(utility, sub);
        if (existsSync(u)) return u;
      }
    }
  }
  // The orchestrator's hc name is "<fleet>-orchestrator"; its folder is orchestrator/. (A null hc
  // name is resolved earlier in the handler by matching orchestrator/HC_ADDR to the terminal id.)
  const orch = join(fleetDir, "orchestrator");
  if (existsSync(join(orch, "NAME")) && readOr(join(orch, "NAME"), "").trim() === lane) return orch;
  return null;
}

// Build the summary text from the lane's files, capped to COMPACT_SUMMARY_BUDGET_CHARS so a huge
// STATE.md cannot make the compaction land over 150k (R71). The `## Decisions in force` section
// (the rules a lane adopted that live nowhere else) is included in FULL regardless; the rest of
// STATE.md is the head up to the budget, then a truncation line naming the full file on disk. When
// even Decisions-in-full plus the header exceeds the budget, overBudget is true and the handler
// falls back to pi's default summary. hasDecisions reports whether the heading is present.
function summaryFromFiles(
  fleetDir: string,
  lane: string,
  folder: string,
): { summary: string; hasDecisions: boolean; overBudget: boolean } {
  const isOrchestrator = folder === join(fleetDir, "orchestrator");
  const statePath = join(folder, "STATE.md");
  const stateText = readOr(statePath, "(no STATE.md)").trim();
  const hasDecisions = /^##\s+Decisions in force\s*$/im.test(stateText);
  const decisions = extractSection(stateText, /^##\s+Decisions in force\s*$/i);

  const header = [
    `# Compaction summary (from files, not the transcript) — ${lane}`,
    "",
    "This lane's living state is on disk; the method rewrites it every turn. This summary carries",
    "the lane's `## Decisions in force` section in full plus the head of STATE.md; the full file",
    "stays on disk, so it does not drift the way an iterative transcript summary would.",
  ];

  // Must-keep: header + the Decisions section in full. If that alone blows the budget, signal a
  // fallback to pi's default summary rather than ship an over-budget summary.
  const mustKeep = [...header];
  if (decisions) mustKeep.push("", "## Decisions in force (verbatim)", "", decisions);
  const mustKeepText = mustKeep.join("\n");
  if (mustKeepText.length > COMPACT_SUMMARY_BUDGET_CHARS) {
    return { summary: mustKeepText, hasDecisions, overBudget: true };
  }

  const parts = [...mustKeep];

  // The rest of STATE.md (the head), truncated to whatever budget remains after the must-keep part.
  // Reserve room for the truncation line itself so the whole summary stays within budget.
  const truncLine = `... (STATE.md truncated; full file at ${statePath})`;
  // 256-char margin covers the section separators ("\n\n## STATE.md\n\n", queue/inbox/roster
  // headings) that are added around the slices but not themselves charged against the budget.
  let remaining = COMPACT_SUMMARY_BUDGET_CHARS - mustKeepText.length - 256;
  let stateSlice = stateText;
  let stateTruncated = false;
  if (stateSlice.length > remaining) {
    stateSlice = stateSlice.slice(0, Math.max(0, remaining - truncLine.length - 1));
    stateTruncated = true;
  }
  parts.push("", "## STATE.md", "", stateSlice);
  if (stateTruncated) parts.push(truncLine);
  remaining -= stateSlice.length + (stateTruncated ? truncLine.length : 0);

  // Queue / inbox / roster, each added only while budget remains.
  const queue = queueSection(readOr(join(folder, "BRIEF.md"), ""));
  if (queue && queue.length < remaining) {
    parts.push("", "## BRIEF.md — task queue", "", queue);
    remaining -= queue.length;
  }

  const inbox = unreadInbox(folder);
  const inboxText = inbox.length ? inbox.map((f) => `- ${f}`).join("\n") : "(none)";
  if (inboxText.length < remaining) {
    parts.push("", "## Unread inbox", "", inboxText);
    remaining -= inboxText.length;
  }

  if (isOrchestrator) {
    const roster = readOr(join(fleetDir, "ROSTER.md"), "(no ROSTER.md)").trim();
    if (roster.length < remaining) parts.push("", "## ROSTER.md", "", roster);
  }

  return { summary: parts.join("\n"), hasDecisions, overBudget: false };
}

// Build the file-derived compaction result for a resolved lane, and append one audit line (plus a
// note when the decisions section was absent) to the lane's log. Shared by the orchestrator branch
// and the dispatcher/worker/utility branch so both produce the same shape.
function summaryResult(
  event: { preparation: { tokensBefore: number; firstKeptEntryId: string } },
  fleetDir: string,
  lane: string,
  folder: string,
  defaulted: (why: string, folder?: string) => undefined,
) {
  const { summary, hasDecisions, overBudget } = summaryFromFiles(fleetDir, lane, folder);

  // Even the capped summary (Decisions in full + header) is over budget: fall back to pi's default
  // summary rather than ship an over-budget summary that would land over 150k (R71).
  if (overBudget) return defaulted(`summary over budget even after cap for ${lane}`, folder);

  // One audit line in the lane's log; a second line when the decisions section was absent, so a
  // thin summary is visible after the fact. Its absence never blocks the compaction.
  const iso = new Date().toISOString();
  try {
    let line = `\ncompacted ${iso} ${event.preparation.tokensBefore} -> summary from files\n`;
    if (!hasDecisions) {
      line += `compacted ${iso} note: STATE.md had no "## Decisions in force" section\n`;
    }
    appendFileSync(join(folder, "log.md"), line);
  } catch {
    // A failed log write must not abort compaction.
  }

  return {
    compaction: {
      summary,
      firstKeptEntryId: event.preparation.firstKeptEntryId,
      tokensBefore: event.preparation.tokensBefore,
      details: { source: "fleet-compact", lane, folder },
    },
  };
}

export default function (pi: ExtensionAPI) {
  // Trigger: fire ctx.compact() once per above-the-line stretch, on `agent_settled` — NOT
  // `turn_end`. turn_end fires mid tool-chain, between a turn and the next; calling ctx.compact()
  // there aborts the lane's running run (stopReason aborted), so compaction lands but the lane's
  // FINISHED/boundary event is never sent and a fleet lane dies mid-task. agent_settled is the
  // final idle boundary (ctx.isIdle() is true; an aborted run still reaches it): the run and its
  // whole tool chain have completed naturally and the lane is between tasks, so compaction never
  // aborts anything and no resume is needed (the finished turn already emitted its event).
  //
  // Fire when context is over COMPACT_AT and the lane was NOT already seen above the line last
  // settle — an unknown/first reading (previousTokens undefined/null) counts as below the line, so
  // the FIRST observation above the line also fires. That covers a lane that loads the extension
  // while already over the line (e.g. after /reload on a live lane past 150k).
  //
  // The extension is NOT compact-once: after a compaction LANDS (success OR failure) the guard is
  // reset to below-the-line, so the NEXT over-line settle fires again. This matters because right
  // after a successful compaction getContextUsage() is briefly null and the next run settles
  // already over the line — without the reset wasBelow would stay false forever and a second
  // crossing would grow unchecked to the sweep's 200k (the retired compact-once bug). Reset points:
  // compaction SUCCESS (onComplete + session_compact) and FAILURE (onError + session_compact_failed).
  // The only moment previousTokens holds an over-line value is a settle that just fired a compaction
  // we are awaiting; its success/failure callback then clears it. Kept light: no exec here;
  // session_before_compact logs the compaction when it lands.
  let previousTokens: number | null | undefined;
  // Reset the guard to "below the line" so the next agent_settled re-fires the trigger. Called on
  // every compaction outcome (success and failure) so a second over-line crossing in the same lane
  // fires a second compaction and a failed one retries, instead of the lane growing to 200k.
  const resetGuard = () => {
    previousTokens = null;
  };
  pi.on("agent_settled", (_event, ctx: ExtensionContext) => {
    const currentTokens = ctx.getContextUsage()?.tokens ?? null;
    if (currentTokens === null) return;
    // No fleet gate: the trigger compacts any pi session at 150k. Only the file summary is
    // fleet-scoped (session_before_compact); outside a fleet pi's default transcript summary runs.
    const wasBelow =
      previousTokens === undefined || previousTokens === null || previousTokens <= COMPACT_AT;
    previousTokens = currentTokens;
    if (currentTokens <= COMPACT_AT || !wasBelow) return;
    const atHeight = currentTokens;
    // Pre-check before calling ctx.compact(): if a compaction could not cut anything (a giant
    // summary is the recent bulk, so nothing precedes the keep window), SKIP the call entirely.
    // Calling ctx.compact() in that state makes pi surface a "Nothing to compact" error and set the
    // hc terminal to state 'error'; skipping avoids the error, while the pinned previousTokens
    // (already set to atHeight above) stops a re-fire at this height. Conservative: only skips when
    // confident nothing is compactable (nothingPrecedesKeepWindow returns false on any doubt), so a
    // real compaction still runs and the R70 pin catches an unexpected refusal.
    try {
      if (nothingPrecedesKeepWindow(ctx.sessionManager.buildContextEntries())) {
        const line = `fleet-compact: nothing compactable before the keep window at ${atHeight}; skipping compaction (pin)`;
        if (ctx.hasUI) ctx.ui.notify(line, "warning");
        else console.error(line);
        return;
      }
    } catch {
      // Could not read the branch: fall through to ctx.compact() and let the R70 pin catch a refusal.
    }
    // Do not await. On a TRANSIENT failure (a 429, an aborted compaction) reset the guard so the
    // next over-line settle retries (R65). On a PERMANENT failure ("Nothing to compact (session too
    // small)") do NOT reset: that happens when context is cacheRead-dominated (a large
    // non-compactable prompt/kept window) so getContextUsage() reads over the line but the
    // compactable transcript is tiny; retrying only re-errors the lane every settle (R70). Leave
    // previousTokens pinned at this height so wasBelow stays false and the trigger does not re-fire
    // at the same height; a later successful compaction (onComplete/session_compact) or a drop below
    // the line and climb back re-arms it. Success always re-arms (R66).
    ctx.compact({
      onComplete: () => {
        resetGuard();
        if (ctx.hasUI) ctx.ui.notify("Compaction completed", "info");
      },
      onError: (error) => {
        if (isPermanentCompactFailure(error.message, false)) {
          previousTokens = atHeight; // pin: do not retry this height (R70)
          const line = `fleet-compact: nothing to compact at ${atHeight} (cacheRead-dominated); not retrying until success or a drop below the line`;
          if (ctx.hasUI) ctx.ui.notify(line, "warning");
          else console.error(line);
          return;
        }
        resetGuard();
        if (ctx.hasUI) ctx.ui.notify(`Compaction failed: ${error.message}`, "error");
      },
    });
  });

  // A compaction that LANDS, however it was triggered (this extension or pi), resets the guard so a
  // second over-line crossing in the same lane fires again (R66). Symmetric with the failure path.
  pi.on("session_compact", (_event, _ctx) => {
    resetGuard();
  });

  // A TRANSIENT compaction failure (a 429, an aborted compaction) resets the guard, so a live lane
  // still over the line retries on its next settle instead of growing to 200k (R65). A PERMANENT
  // failure ("Nothing to compact (session too small)") is left pinned instead -- retrying only
  // re-errors a cacheRead-dominated lane every settle (R70); success or a drop below the line
  // re-arms it. event.aborted marks the transient aborted case; event.errorMessage carries the
  // reason for non-abort failures.
  pi.on("session_compact_failed", (event, _ctx) => {
    if (isPermanentCompactFailure(event.errorMessage, event.aborted)) return; // leave guard pinned
    resetGuard();
  });

  pi.on("session_before_compact", async (event, ctx) => {
    // Never return silently: every default-summary path says why on one line, so a lane that gets
    // pi's default summary instead of the file summary is visible after the fact. A notify/log
    // failure must not throw. When a folder is known, append to its log.md; otherwise notify (if a
    // UI) and always console.error.
    const defaulted = (why: string, folder?: string) => {
      const line = `fleet-compact: ${why}; pi default summary`;
      try {
        if (folder) appendFileSync(join(folder, "log.md"), `\n${new Date().toISOString()} ${line}\n`);
      } catch {
        /* a failed log write must not throw */
      }
      try {
        if (ctx.hasUI) ctx.ui.notify(line, "warning");
        else console.error(line);
      } catch {
        /* a failed notify must not throw */
      }
      return undefined;
    };

    if (!inFleet()) return; // Outside a fleet: pi's default transcript summary runs (not a fault).
    const fleetDir = process.env.FLEET_DIR as string;

    const termId = process.env.HC_TERMINAL_ID;
    if (!termId) return defaulted("no HC_TERMINAL_ID in env");

    // The orchestrator is started by the user (not `hc run --name`), so its hc name is null and the
    // name path below would bail. Detect it first: its folder carries HC_ADDR = its terminal id.
    // When that matches, the lane IS the orchestrator; name comes from orchestrator/NAME.
    const orchDir = join(fleetDir, "orchestrator");
    const orchAddr = readOr(join(orchDir, "HC_ADDR"), "").trim();
    if (orchAddr && orchAddr === termId) {
      const orchName = readOr(join(orchDir, "NAME"), "orchestrator").trim() || "orchestrator";
      return summaryResult(event, fleetDir, orchName, orchDir, defaulted);
    }

    // Otherwise the lane name is the hc terminal name; fleet-self.sh validates it is a fleet lane.
    let lane: string;
    let labelFleet = "";
    try {
      const got = await pi.exec(hcBin(), ["get", termId, "--json"], { timeout: 10000 });
      if (got.code !== 0) return defaulted(`hc get ${termId} failed`);
      const rec = JSON.parse(got.stdout);
      lane = (rec.name ?? "").trim();
      labelFleet = (rec.labels?.fleet ?? "").trim();
      if (!lane) return defaulted(`terminal ${termId} has no hc name`);
    } catch {
      return defaulted(`hc get ${termId} threw`);
    }

    try {
      const self = await pi.exec(scriptPath("fleet-self.sh"), [lane], { timeout: 10000 });
      if (self.code !== 0) {
        // fleet-self.sh reads FLEET_DIR from the hc terminal argv, which a BASH-RESTARTED lane lacks
        // (restarted as /bin/bash then `pi --session`, so FLEET_DIR is in the pi PROCESS env but not
        // argv). We are already inside that process and inFleet() passed, so trust process.env
        // FLEET_DIR when the hc label still names this fleet and FLEET_DIR is under ~/.claude/fleets
        // -- this keeps the "is this really a fleet lane" intent (the label must match the fleet
        // basename), it just no longer requires argv to carry FLEET_DIR. We fix it in the extension,
        // not in a pack's restart-spawn code, because that spawn code lives outside this repo; the
        // in-repo fix is here.
        const fleetsRoot = join(home, ".claude", "fleets") + "/";
        const trusted =
          labelFleet !== "" &&
          labelFleet === basename(fleetDir) &&
          (fleetDir + "/").startsWith(fleetsRoot);
        if (!trusted) return defaulted(`${lane} is not a fleet lane (fleet-self failed, label mismatch)`);
      } else {
        // fleet-self prints FLEET_DIR=<path> and LANE=<name>; confirm both agree with ours.
        const out = self.stdout;
        const selfDir = /^FLEET_DIR=(.*)$/m.exec(out)?.[1]?.trim();
        const selfLane = /^LANE=(.*)$/m.exec(out)?.[1]?.trim();
        if (selfDir !== fleetDir || selfLane !== lane)
          return defaulted(`${lane} fleet-self disagrees (dir ${selfDir}, lane ${selfLane})`);
      }
    } catch {
      return defaulted(`fleet-self.sh threw for ${lane}`);
    }

    const folder = laneFolder(fleetDir, lane);
    if (!folder) return defaulted(`no lane folder for ${lane}`);

    return summaryResult(event, fleetDir, lane, folder, defaulted);

  });
}
