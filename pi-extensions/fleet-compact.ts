/**
 * Compaction — this extension owns the compact -> reload -> resume CYCLE end to end: it *triggers*
 * compaction at 150k (in any pi session), *summarises* from a fleet lane's files (in a fleet), and
 * on a successful compaction *reloads* the runtime and *resumes* the lane from the new frame.
 *
 * 1. Trigger (`agent_settled` -> `/fleet-cycle`): in ANY pi session, once context has crossed
 *    150000 tokens and the session goes idle, dispatch the `/fleet-cycle` command (which only a
 *    command handler can do, because `ctx.reload()` is on `ExtensionCommandContext` only). The
 *    command runs the same pre-check and `ctx.compact()` as before; ONLY on a successful compaction
 *    it persists a cycle marker and calls `ctx.reload()`. This is the 150k auto-compaction rule, in the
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

import {
  existsSync,
  readdirSync,
  readFileSync,
  appendFileSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionCommandContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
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

// --- #41: trustworthy-reading predicates ----------------------------------------------------------
// A ContextUsage.tokens reading is a MEASUREMENT only when real assistant usage backs it since the
// latest compaction. Pi 1.9.1's getContextUsage() otherwise falls back to a chars/4 projection
// (estimateProjectedContextTokens) with no assistant usage behind it; the trigger used to treat that
// as a real crossing. These are pure over session entries so they unit-test without pi.
export type EntryLike = { type: string; message?: { role: string; stopReason?: string; usage?: UsageLike } };
export interface UsageLike {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens?: number;
}

// pi's calculateContextTokens: totalTokens, else the sum of the four usage fields.
export function usageContextTokens(usage: UsageLike): number {
  return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

// Mirrors pi's getAssistantUsage: an aborted, error or zero-usage assistant message is not a measurement.
function realAssistantUsage(message: EntryLike["message"]): UsageLike | undefined {
  if (!message || message.role !== "assistant") return undefined;
  if (message.stopReason === "aborted" || message.stopReason === "error") return undefined;
  if (!message.usage || usageContextTokens(message.usage) <= 0) return undefined;
  return message.usage;
}

// True when a real assistant usage entry follows the latest compaction (or anywhere, with none).
export function hasUsageSinceCompaction(entries: readonly EntryLike[]): boolean {
  let start = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].type === "compaction") {
      start = i + 1;
      break;
    }
  }
  for (let i = start; i < entries.length; i++) {
    if (entries[i].type === "message" && realAssistantUsage(entries[i].message)) return true;
  }
  return false;
}

// The trigger's reading: the number only when it is a measurement, else null (unknown).
export function trustworthyTokens(reading: number | null | undefined, entries: readonly EntryLike[]): number | null {
  if (reading === null || reading === undefined) return null;
  return hasUsageSinceCompaction(entries) ? reading : null;
}

// A crossing: a MEASURED above-line reading whose previous reading was below the line or absent (the
// first measured over-line reading still fires, R65). A previous above-line reading is not a new
// crossing (R66). Callers pass only trustworthy readings.
export function isRealCrossing(previous: number | null | undefined, current: number | null, compactAt: number): boolean {
  if (current === null) return false;
  if (current <= compactAt) return false;
  return previous === null || previous === undefined || previous <= compactAt;
}

// Skip ctx.compact() (no call, no error) when the real context is under the line, or nothing precedes
// the keep window (pi's "session too small" refusal).
export function shouldSkipCompaction(realTokens: number | null, compactAt: number, nothingCompactable: boolean): boolean {
  if (nothingCompactable) return true;
  return realTokens !== null && realTokens <= compactAt;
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

// --- The cycle marker (survives the reload) --------------------------------------------------
//
// In-memory extension state is gone after ctx.reload() (a fresh runtime). To carry "a cycle just
// ran, resume me" across the reload we persist a small marker FILE keyed to the session, under the
// session's own dir (ctx.sessionManager.getSessionDir(), a stable per-session path the docs expose
// on ReadonlySessionManager). A file is chosen over a custom session entry because the marker must
// NOT become part of the transcript (it would be re-summarised next compaction and could re-trigger
// a resend); a dir-local file is out-of-band, is removed the instant it is read, and is trivially
// greppable for the live proof. The marker records that a cycle ran and, in a fleet, the lane
// folder, so the resume prompt can point at the real STATE.md / BRIEF / inbox paths.
interface CycleMarker {
  cycledAt: string;
  sessionId: string;
  fleet: boolean;
  folder?: string;
  lane?: string;
  // The MCP server namespaces present BEFORE the reload (e.g. ["mcp__fslocal", "mcp__stripe"]).
  // The new runtime polls pi.getAllTools() until every one of these namespaces has its tools back
  // (the server has reconnected) before sending the resume, so the resume turn does not run while
  // mcp_servers/codemode are still mid-rebind — which is what left a `{codemode:null,...}` section
  // delta whose next turn added a 5th cache_control block and 400'd (R85). Empty = nothing to wait
  // for (no MCP servers: a plain reload resumes immediately).
  mcpNamespaces?: string[];
}

// The MCP namespaces a session is carrying, read from tool names. Pi names every MCP tool
// `mcp__<server>__<tool>` (docs § Find tools), so the namespace is the `mcp__<server>` prefix. We
// gate the resume on these because a reconnecting MCP server is exactly what moves the codemode /
// mcp_servers system sections after session_start: pi re-adds the section when the server's tools
// arrive, and pi.getAllTools() reflects that arrival LIVE (unlike ctx.getSystemPrompt(), which only
// recomputes sections when a prompt starts — so polling the prompt string can never see the rebind).
function mcpNamespacesFromTools(toolNames: readonly string[]): string[] {
  const ns = new Set<string>();
  for (const name of toolNames) {
    // mcp__<server>__<tool>: split on the `__` delimiter. The server name may itself contain single
    // underscores (mcp__dev_radius__read), so take the second `__`-delimited segment, not the first
    // underscore. parts = ["mcp", "<server>", "<tool...>"].
    const parts = name.split("__");
    if (parts.length >= 3 && parts[0] === "mcp" && parts[1]) ns.add(`mcp__${parts[1]}`);
  }
  return [...ns];
}

// The marker is keyed to the SESSION id, not just the session DIR: getSessionDir() is the cwd slug,
// so two sessions in one cwd (a `--session` resume, a slug collision) would share one
// `.fleet-cycle-marker.json` and one session's reload could take another's resume or a stale one
// (R80). `.fleet-cycle-<sessionId>.json` is per session, and takeMarker re-checks the id inside.
function markerPath(sessionDir: string, sessionId: string): string {
  return join(sessionDir, `.fleet-cycle-${sessionId}.json`);
}

function writeMarker(sessionDir: string, sessionId: string, marker: CycleMarker): void {
  try {
    writeFileSync(markerPath(sessionDir, sessionId), JSON.stringify(marker));
  } catch {
    // A failed marker write only means no resume after the reload; it must not throw.
  }
}

// Remove a marker if it is still on disk. Used after `await ctx.reload()`: on a SUCCESSFUL reload
// the new runtime's session_start already consumed (deleted) it, so this is a no-op; on a BLOCKED
// reload (the reload returned into the old frame without replacing it) the marker is still there and
// this clears it, so a later unrelated /reload never consumes a stale marker and injects a stray
// resume (R78). A failed unlink must not throw.
function clearMarker(sessionDir: string, sessionId: string): void {
  try {
    unlinkSync(markerPath(sessionDir, sessionId));
  } catch {
    /* already gone, or unwritable: nothing to clear */
  }
}

// Read AND delete in one step: the marker gates resume, and clearing it BEFORE the resend is what
// guarantees exactly one resume per cycle (a second reload, or a crash mid-resume, finds no marker
// and sends nothing). Returns null when absent, unreadable, or for a DIFFERENT session id (a stale
// or foreign marker in a shared cwd).
function takeMarker(sessionDir: string, sessionId: string): CycleMarker | null {
  const p = markerPath(sessionDir, sessionId);
  let raw: string;
  try {
    raw = readFileSync(p, "utf8");
  } catch {
    return null; // no marker: a plain reload, nothing to resume
  }
  try {
    unlinkSync(p);
  } catch {
    // If we cannot delete it, do NOT resume: resuming while the marker persists would loop.
    return null;
  }
  try {
    const marker = JSON.parse(raw) as CycleMarker;
    // Guard against a foreign marker whose filename id somehow does not match its content (a manual
    // edit, a truncated write): only resume when the recorded id is this session's.
    if (marker.sessionId !== sessionId) return null;
    return marker;
  } catch {
    return null;
  }
}

// A QUIET copy of the lane resolution used by session_before_compact, for the cycle marker and the
// resume prompt: resolve this terminal to its fleet lane folder, returning null on any uncertainty
// (outside a fleet, no hc, not a fleet lane) rather than logging a default reason. Mirrors
// summaryFromFiles' folder resolution so the resume prompt points at the same STATE.md/BRIEF/inbox.
async function resolveLaneQuiet(
  pi: ExtensionAPI,
): Promise<{ fleetDir: string; lane: string; folder: string } | null> {
  if (!inFleet()) return null;
  const fleetDir = process.env.FLEET_DIR as string;
  const termId = process.env.HC_TERMINAL_ID;
  if (!termId) return null;

  // The orchestrator: its folder carries HC_ADDR = its terminal id; name comes from orchestrator/NAME.
  const orchDir = join(fleetDir, "orchestrator");
  const orchAddr = readOr(join(orchDir, "HC_ADDR"), "").trim();
  if (orchAddr && orchAddr === termId) {
    const orchName = readOr(join(orchDir, "NAME"), "orchestrator").trim() || "orchestrator";
    return { fleetDir, lane: orchName, folder: orchDir };
  }

  let lane: string;
  try {
    const got = await pi.exec(hcBin(), ["get", termId, "--json"], { timeout: 10000 });
    if (got.code !== 0) return null;
    const rec = JSON.parse(got.stdout);
    lane = (rec.name ?? "").trim();
    if (!lane) return null;
  } catch {
    return null;
  }
  const folder = laneFolder(fleetDir, lane);
  if (!folder) return null;
  return { fleetDir, lane, folder };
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

  // The height (context tokens) at the settle that fired this cycle. agent_settled sets it before
  // dispatching /fleet-cycle; the command handler reads it for the R70 pin and the audit lines. A
  // closure variable, not transcript state, so it survives the dispatch but not the reload (after a
  // reload the fresh runtime starts below the line, so it is never needed there).
  let cycleHeight: number | null = null;
  // Guards a cycle already in flight: agent_settled sets it true before dispatching /fleet-cycle,
  // and the COMMAND HANDLER clears it in a finally when it is done. It must not be cleared by the
  // sendUserMessage promise — that resolves when the command is DISPATCHED, not when the handler
  // finishes, so a second settle during the compaction would dispatch a second /fleet-cycle and
  // CANCEL the in-flight one (observed: a compact/cancel loop). The handler owning the flag is what
  // makes the cycle run to completion before any re-fire.
  let cycleInFlight = false;
  // Set true when a cycle compacted successfully but could NOT reload because the runtime was busy
  // (a beat/event queued during the compaction started a run; ctx.reload() would hit "Wait for the
  // current response to finish" and return WITHOUT reloading, R78). The marker is already on disk;
  // the next agent_settled, now idle, re-dispatches a reload-only /fleet-cycle to finish the cycle.
  let reloadPending = false;

  // The compact -> reload -> resume CYCLE. Only a command handler holds ExtensionCommandContext, so
  // only here can we call ctx.reload(). RELOAD DECISION (Austin's ruling): compact + reload + resume
  // on EVERY 150k crossing, by default. The one argument against is the reload cost, and it is
  // ~0: the cached system-prompt prefix survives the reload and the compaction already rewrote the
  // summary + kept window, so the first post-cycle turn is within measurement noise of a
  // compact-without-reload turn (measured cacheRead 55,760 / cacheWrite 37,178 vs 55,760 / 37,512).
  // We reload every crossing so the lane always runs the latest plugin/skill code ("nobody reloads
  // itself"). The decision point is this handler: a reviewer who wants compact-WITHOUT-reload
  // deletes the marker-write + reload block below and the resume on session_start, leaving the
  // pre-check/compact/guard exactly as is.
  // A manual `/fleet-cycle` typed below the 150k line is ALLOWED, as a deliberate escape hatch (force
  // a compact+reload+resume now). It is safe: cycleHeight is cleared in the finally after every run,
  // so a manual run never pins or audits at a stale height (R83); a below-the-line session with
  // nothing to compact just takes the permanent-fail path (no reload, no marker), as any failed
  // compaction does.
  pi.registerCommand("fleet-cycle", {
    description: "Compact at the 150k line, then reload the runtime and resume the lane",
    handler: async (_args, ctx: ExtensionCommandContext) => {
      // Own the in-flight flag: clear it (and cycleHeight) only when this handler is done. The
      // success path returns before the finally because the reload is terminal; the finally still
      // runs on the skip/failure/deferred paths. A reload tears down this runtime, so clearing
      // cycleInFlight there is moot — the fresh runtime starts with its own flag false.
      //
      // A reload-only re-dispatch (reloadPending, from a deferred cycle) carries no fresh height; it
      // reuses the last cycleHeight only for audit lines, and the compaction below is a no-op second
      // time (context is already under the line) — but the pre-check / compact guard still run and,
      // finding nothing before the keep window OR a tiny session, they do NOT re-reload. So a
      // reload-only pass must bypass the compaction and go straight to the reload. We detect it by
      // reloadPending being set when the handler starts.
      const resumingReloadOnly = reloadPending;
      reloadPending = false;
      const atHeight = cycleHeight ?? ctx.getContextUsage()?.tokens ?? COMPACT_AT;
      try {
        if (resumingReloadOnly) {
          // The compaction already landed and wrote the marker on the earlier (busy) pass; all that
          // is left is the reload. Only reload if idle now; if still busy, defer again.
          if (!ctx.isIdle()) {
            reloadPending = true;
            return;
          }
          const sessionDir = ctx.sessionManager.getSessionDir();
          const sessionId = ctx.sessionManager.getSessionId();
          if (ctx.hasUI) ctx.ui.notify("Reloading (deferred cycle)", "info");
          await ctx.reload();
          // Old frame. A SUCCESSFUL reload never returns here (the runtime is replaced); reaching
          // this line means the reload was BLOCKED even though isIdle() was true just above — the
          // lane silently stays on old code. Log one line so a stuck deferred cycle is visible after
          // the fact (R86), then clear the marker so no later /reload consumes it (R78).
          const line =
            "fleet-compact: deferred reload returned without reloading (blocked while idle); lane stays on old code until the next cycle";
          if (ctx.hasUI) ctx.ui.notify(line, "warning");
          else console.error(line);
          clearMarker(sessionDir, sessionId);
          return;
        }
        // Pre-check before calling ctx.compact(): if a compaction could not cut anything (a giant
        // summary is the recent bulk, so nothing precedes the keep window), SKIP the call entirely.
        // Calling ctx.compact() in that state makes pi surface a "Nothing to compact" error and set
        // the hc terminal to state 'error'. A skip is NOT a successful compaction: no marker, no
        // reload, no resume. Pin previousTokens at this height so the trigger does not re-fire here.
        // Conservative: only skips when confident nothing is compactable (nothingPrecedesKeepWindow
        // returns false on any doubt), so a real compaction still runs and the R70 pin catches a refusal.
        try {
          // #41 defence in depth: a stray or hand-sent /fleet-cycle on a session whose real context is
          // under the line, or too small to compact, takes this clean skip (pin, no error, no reload, no
          // marker). The real context is the backed reading only; a projection-only figure is unknown.
          const entries = ctx.sessionManager.buildContextEntries();
          const realTokens = trustworthyTokens(ctx.getContextUsage()?.tokens ?? null, ctx.sessionManager.getBranch() as EntryLike[]);
          const nothing = nothingPrecedesKeepWindow(entries);
          if (shouldSkipCompaction(realTokens, COMPACT_AT, nothing)) {
            // Pin only a measured height: an unknown reading must not become the previous value (#41).
            if (realTokens !== null) previousTokens = realTokens;
            const why = nothing ? "nothing compactable before the keep window" : `real context ${realTokens} is under the line`;
            const line = `fleet-compact: ${why} at ${atHeight}; skipping compaction (pin)`;
            if (ctx.hasUI) ctx.ui.notify(line, "warning");
            else console.error(line);
            return;
          }
        } catch {
          // Could not read the branch: fall through to ctx.compact() and let the R70 pin catch a refusal.
        }

        // Run the compaction and await its outcome. On a TRANSIENT failure (a 429, an aborted
        // compaction) reset the guard so the next over-line settle retries (R65). On a PERMANENT
        // failure ("Nothing to compact (session too small)") do NOT reset: context is
        // cacheRead-dominated so retrying only re-errors the lane every settle (R70); pin at this
        // height, a later success or a drop below the line re-arms it. NEITHER failure reloads or
        // persists the marker.
        const outcome = await new Promise<"success" | "permanent" | "transient">((resolve) => {
          ctx.compact({
            onComplete: () => resolve("success"),
            onError: (error) =>
              resolve(isPermanentCompactFailure(error.message, false) ? "permanent" : "transient"),
          });
        });

        if (outcome === "permanent") {
          // Pin: do not retry this height (R70). Only a measured height is pinned (#41).
          if (trustworthyTokens(atHeight, ctx.sessionManager.getBranch() as EntryLike[]) !== null) previousTokens = atHeight;
          const line = `fleet-compact: nothing to compact at ${atHeight} (cacheRead-dominated); not retrying until success or a drop below the line`;
          if (ctx.hasUI) ctx.ui.notify(line, "warning");
          else console.error(line);
          return;
        }
        if (outcome === "transient") {
          resetGuard();
          if (ctx.hasUI) ctx.ui.notify("Compaction failed; will retry on next settle", "error");
          return;
        }

        // SUCCESS. Re-arm the guard (R66), persist the cycle marker, then reload. Code AFTER
        // ctx.reload() runs in the OLD frame (docs § ctx.reload): treat it as terminal — the new
        // runtime's session_start(reason: "reload") owns the resume. Right after a successful
        // compaction context is under the line, so the reload does NOT re-trigger a compaction, and
        // the marker (not the token height) is what gates the single resume.
        resetGuard();
        const sessionDir = ctx.sessionManager.getSessionDir();
        const sessionId = ctx.sessionManager.getSessionId();
        const lane = await resolveLaneQuiet(pi);
        // Record which MCP namespaces this runtime carries NOW, so the new runtime waits for exactly
        // those servers to reconnect before resuming (R85). Read before the reload, on the old frame,
        // where every server is connected.
        const mcpNamespaces = mcpNamespacesFromTools(pi.getAllTools().map((t) => t.name));
        writeMarker(sessionDir, sessionId, {
          cycledAt: new Date().toISOString(),
          sessionId,
          fleet: !!lane,
          folder: lane?.folder,
          lane: lane?.lane,
          mcpNamespaces,
        });
        // Only reload when the runtime is idle. A beat/event queued DURING the compaction is flushed
        // by compaction_end before onComplete, so a run can be in flight here; ctx.reload() would
        // then hit "Wait for the current response to finish" and return WITHOUT reloading, leaving
        // the marker on disk for a later unrelated /reload to consume (R78). Defer instead: the
        // marker stays, reloadPending re-dispatches a reload-only /fleet-cycle on the next settle.
        if (!ctx.isIdle()) {
          reloadPending = true;
          const line = "fleet-compact: compacted but runtime busy; deferring reload to next settle";
          if (ctx.hasUI) ctx.ui.notify(line, "warning");
          else console.error(line);
          return;
        }
        if (ctx.hasUI) ctx.ui.notify("Compaction completed; reloading", "info");
        await ctx.reload();
        // Old frame after reload. On a successful reload the new runtime already consumed the marker;
        // on a blocked reload (returned without replacing the runtime) the marker is still here —
        // clear it so a later unrelated /reload never injects a stray resume (R78).
        clearMarker(sessionDir, sessionId);
        return; // terminal
      } finally {
        cycleInFlight = false;
        cycleHeight = null; // R83: do not let a stale height pin/audit a later manual /fleet-cycle
      }
    },
  });

  pi.on("agent_settled", (_event, ctx: ExtensionContext) => {
    // A deferred reload takes priority over the crossing check: a cycle already compacted (context
    // is under the line now) but could not reload because the runtime was busy. Re-dispatch a
    // reload-only /fleet-cycle now that the lane has settled idle (R78). Not gated on the line — the
    // compaction already happened; this only finishes the reload.
    if (reloadPending && !cycleInFlight) {
      cycleInFlight = true;
      pi.sendUserMessage("/fleet-cycle", { expandPromptTemplates: true });
      return;
    }
    // #41: a projection-only reading (no real assistant usage since the latest compaction) is unknown,
    // not a measurement. It neither fires nor writes previousTokens, so it cannot make the next
    // reading look like a crossing. trustworthyTokens returns null for it.
    const currentTokens = trustworthyTokens(
      ctx.getContextUsage()?.tokens ?? null,
      ctx.sessionManager.getBranch() as EntryLike[],
    );
    if (currentTokens === null) return;
    // No fleet gate: the trigger compacts any pi session at 150k. Only the file summary is
    // fleet-scoped (session_before_compact); outside a fleet pi's default transcript summary runs.
    const crossed = isRealCrossing(previousTokens, currentTokens, COMPACT_AT);
    previousTokens = currentTokens;
    if (!crossed) return;
    if (cycleInFlight) return; // a /fleet-cycle is already running; do not dispatch a second
    cycleInFlight = true;
    cycleHeight = currentTokens;
    // Dispatch the cycle command. Only a command handler can call ctx.reload(); agent_settled holds
    // only ExtensionContext. Sent from agent_settled, the command runs after all settled handlers
    // finish, while the agent is idle. expandPromptTemplates dispatches it as a COMMAND (not model
    // input). The command handler clears cycleInFlight when it is done — NOT this call, which
    // resolves on dispatch, long before the compaction finishes.
    pi.sendUserMessage("/fleet-cycle", { expandPromptTemplates: true });
  });

  // A compaction that LANDS, however it was triggered (this extension or pi), resets the guard so a
  // second over-line crossing in the same lane fires again (R66). Symmetric with the failure path.
  pi.on("session_compact", (_event, _ctx) => {
    resetGuard();
  });

  // RESUME from the NEW runtime. After ctx.reload() the fresh extension instance gets session_start
  // with reason "reload"; a persisted cycle marker means a compaction just ran and this lane should
  // carry on. takeMarker reads AND deletes the marker BEFORE queuing the resume prompt, so exactly
  // one resume fires per cycle (a reload with no marker — a human /reload, a plugin-change reload —
  // sends nothing). A reload does not re-trigger a compaction: right after the compaction context is
  // under the line, and the marker, not the token height, gates the resume. Only reason "reload"
  // (not startup/new/resume/fork) carries a cycle.
  //
  // CRUCIAL (R79/R85): the resume prompt must NOT be sent until the new runtime's RESOURCE sections
  // (mcp_servers, codemode) have rebound. If it is sent too early, the resume turn carries a system
  // delta of e.g. `{codemode:null, mcp_servers:null}` (or `{mcp_servers:set, codemode:null}` —
  // codemode rebinds LATER than mcp); the FOLLOWING turn re-sets the missing section, and Claude
  // then sees >4 cache_control blocks ("A maximum of 4 blocks with cache_control may be provided.
  // Found 5") and 400s the turn, losing its input (upstream pi bug:
  // https://github.com/earendil-works/pi/issues/13035).
  //
  // A fixed `setTimeout(0)` is NOT enough: it is a guess at timing, and the MCP servers (hence the
  // codemode / mcp_servers sections) rebind AFTER it fires (R85). It cannot poll ctx.getSystemPrompt()
  // either: that string only recomputes when a prompt STARTS, so between session_start and the resume
  // it never shows the rebind (verified live — codemode stayed absent for 8s). The live signal is
  // pi.getAllTools(): an MCP server's tools appear in it the moment the server reconnects (verified:
  // the server's 16 tools showed up at ~600ms). So we POLL pi.getAllTools() until every MCP namespace
  // present before the reload (marker.mcpNamespaces) has its tools back, THEN send the resume.
  // Bounded at RESUME_WAIT_MS: on timeout we resume ANYWAY with a logged warning, so a lane is never
  // left un-resumed; the happy path waits for the real reconnect.
  //
  // Why poll and not an event: `agent_settled` never fires after a reload with no active run (the
  // resume IS what would start one — a deadlock). `mcp_servers_change` fires only for servers an
  // extension REGISTERS, and HANDLING it "marks the extension as the one that connects registered
  // servers" (docs § mcp_servers_change) — a role this extension must not take on. A bounded poll of
  // getAllTools() has no such side effect and covers mcp.json servers too. A single pending poll is
  // kept (a second reload clears the prior loop before starting its own), preserving one resume.
  const RESUME_WAIT_MS = 10_000;
  const RESUME_POLL_MS = 100;
  let pendingResumeTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleResume = (ctx: ExtensionContext, wantNamespaces: string[], prompt: string) => {
    if (pendingResumeTimer) clearTimeout(pendingResumeTimer);
    const deadline = Date.now() + RESUME_WAIT_MS;
    const poll = () => {
      pendingResumeTimer = null;
      let ready = true;
      try {
        const have = new Set(mcpNamespacesFromTools(pi.getAllTools().map((t) => t.name)));
        ready = wantNamespaces.every((ns) => have.has(ns));
      } catch {
        // Cannot read the tools: do not spin on it; resume now rather than risk never resuming.
        ready = true;
      }
      if (!ready && Date.now() < deadline) {
        pendingResumeTimer = setTimeout(poll, RESUME_POLL_MS);
        return;
      }
      if (!ready) {
        const line = `fleet-compact: MCP servers ${wantNamespaces.join(",")} did not reconnect within ${RESUME_WAIT_MS}ms; resuming anyway`;
        if (ctx.hasUI) ctx.ui.notify(line, "warning");
        else console.error(line);
      }
      pi.sendUserMessage(prompt);
    };
    // First check on a macrotask so session_start returns before we poll.
    pendingResumeTimer = setTimeout(poll, 0);
  };
  pi.on("session_start", (event, ctx) => {
    if (event.reason !== "reload") return;
    const marker = takeMarker(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionId());
    if (!marker) return; // a plain reload, nothing to resume
    const wantNamespaces = marker.mcpNamespaces ?? [];
    if (marker.fleet && marker.folder) {
      // In a fleet: point at the real living-state paths, mirroring how summaryFromFiles resolves
      // the lane folder, so the lane re-grounds from disk and carries on.
      const folder = marker.folder;
      scheduleResume(
        ctx,
        wantNamespaces,
        [
          "You just compacted and reloaded (the fleet-compact cycle). Re-read your living state and",
          "carry on where you left off — do not restart your task:",
          `- STATE.md: ${join(folder, "STATE.md")}`,
          `- your BRIEF task queue: ${join(folder, "BRIEF.md")}`,
          `- your inbox: ${join(folder, "inbox")}`,
        ].join("\n"),
      );
    } else {
      // Outside a fleet: a short nudge, nothing else.
      scheduleResume(ctx, wantNamespaces, "You just compacted and reloaded. Continue where you left off.");
    }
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
