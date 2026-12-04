/**
 * Fleet compaction — when a fleet lane compacts, summarise from the lane's files, not the
 * transcript. The method already writes a lane's living state to disk (STATE.md, its BRIEF's
 * task queue, its inbox). A compaction summary built from those files is deterministic and does
 * not drift the way pi's iterative transcript summaries do (pi `docs/compaction.md` §
 * "repeated compactions"). Outside a fleet this extension does nothing: pi's default summary runs.
 *
 * Shell work goes through pi.exec with argument arrays, never a shell string. Nothing runs in
 * the factory: no timers, no watchers. The handler fires only when pi compacts.
 *
 * Install: this file is linked into ~/.pi/agent/extensions/ by install.sh at the repo root, and
 * is listed in package.json pi.extensions. Reload after an edit with /reload.
 */

import { existsSync, readdirSync, readFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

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

// Find the lane's folder from its name: a dispatcher, a worker, or the orchestrator.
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
  // The orchestrator's hc name is "<fleet>-orchestrator"; its folder is orchestrator/.
  const orch = join(fleetDir, "orchestrator");
  if (existsSync(join(orch, "NAME")) && readOr(join(orch, "NAME"), "").trim() === lane) return orch;
  return null;
}

// Build the summary text from the lane's files. Returns null when there is nothing to summarise.
// The summary carries STATE.md whole, so its `## Decisions in force` section (the rules a lane
// adopted that live nowhere else) rides along. hasDecisions reports whether that heading is
// present, so the handler can log its absence without ever requiring it (older STATE.md compact).
function summaryFromFiles(
  fleetDir: string,
  lane: string,
  folder: string,
): { summary: string; hasDecisions: boolean } {
  const isOrchestrator = folder === join(fleetDir, "orchestrator");
  const stateText = readOr(join(folder, "STATE.md"), "(no STATE.md)").trim();
  const hasDecisions = /^##\s+Decisions in force\s*$/im.test(stateText);
  const parts: string[] = [
    `# Compaction summary (from files, not the transcript) — ${lane}`,
    "",
    "This lane's living state is on disk; the method rewrites it every turn. This summary is",
    "those files verbatim, so it does not drift the way an iterative transcript summary would.",
    "The lane's `## Decisions in force` section (inside STATE.md) carries the rules it adopted",
    "during the run that are written nowhere else.",
    "",
    "## STATE.md",
    "",
    stateText,
  ];

  const queue = queueSection(readOr(join(folder, "BRIEF.md"), ""));
  if (queue) {
    parts.push("", "## BRIEF.md — task queue", "", queue);
  }

  const inbox = unreadInbox(folder);
  parts.push("", "## Unread inbox", "", inbox.length ? inbox.map((f) => `- ${f}`).join("\n") : "(none)");

  if (isOrchestrator) {
    parts.push("", "## ROSTER.md", "", readOr(join(fleetDir, "ROSTER.md"), "(no ROSTER.md)").trim());
  }

  return { summary: parts.join("\n"), hasDecisions };
}

export default function (pi: ExtensionAPI) {
  pi.on("session_before_compact", async (event, _ctx) => {
    const fleetDir = process.env.FLEET_DIR;
    if (!fleetDir || !existsSync(fleetDir)) return; // Outside a fleet: pi's default summary.

    const termId = process.env.HC_TERMINAL_ID;
    if (!termId) return;

    // The lane name is the hc terminal name; fleet-self.sh validates the terminal is a fleet lane.
    let lane: string;
    try {
      const got = await pi.exec(hcBin(), ["get", termId, "--json"], { timeout: 10000 });
      if (got.code !== 0) return;
      lane = (JSON.parse(got.stdout).name ?? "").trim();
      if (!lane) return;
    } catch {
      return;
    }

    try {
      const self = await pi.exec(scriptPath("fleet-self.sh"), [lane], { timeout: 10000 });
      if (self.code !== 0) return; // Not a fleet lane: pi's default summary.
      // fleet-self prints FLEET_DIR=<path> and LANE=<name>; confirm both agree with ours.
      const out = self.stdout;
      const selfDir = /^FLEET_DIR=(.*)$/m.exec(out)?.[1]?.trim();
      const selfLane = /^LANE=(.*)$/m.exec(out)?.[1]?.trim();
      if (selfDir !== fleetDir || selfLane !== lane) return;
    } catch {
      return;
    }

    const folder = laneFolder(fleetDir, lane);
    if (!folder) return; // Folder not found: pi's default summary.

    const { summary, hasDecisions } = summaryFromFiles(fleetDir, lane, folder);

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
  });
}
