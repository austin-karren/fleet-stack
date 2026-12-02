/**
 * Fleet — read a fleet's state and check a repo's pack from inside pi.
 *
 * Commands (all read-only; they change nothing in a fleet):
 *   /fleet-status [fleet]   roster rows, open inbox events, and the orchestrator's STATE.md head
 *   /fleet-pack <checkout>  run the pack gate (pack-check.sh) and show its output
 *
 * Shell work goes through pi.exec with argument arrays, never a shell string. Nothing runs in
 * the factory: no timers, no watchers. A fleet's own beat timers do the periodic work.
 *
 * Install: this file is linked into ~/.pi/agent/extensions/ by install.sh at the repo root.
 * Reload after an edit with /reload.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const home = homedir();
const fleetsRoot = join(home, ".claude", "fleets");
// The gate ships beside this file (a package install) and is also linked under ~/.agents (install.sh).
const here = dirname(fileURLToPath(import.meta.url));
const gateCandidates = [
  join(here, "..", "skills", "method", "workflow", "bin", "pack-check.sh"),
  join(home, ".agents", "skills", "workflow", "bin", "pack-check.sh"),
];
const gate = gateCandidates.find((p) => existsSync(p)) ?? gateCandidates[1];

function fleetDir(name: string | undefined): string | null {
  if (name) {
    // A fleet name is one path segment; "../x" and "a/b" are not fleets.
    if (name.includes("/") || name === "." || name === "..") return null;
    const dir = join(fleetsRoot, name);
    return existsSync(dir) ? dir : null;
  }
  // Default to the fleet that owns this terminal, read from FLEET_DIR when pi was started under one.
  const env = process.env.FLEET_DIR;
  return env && existsSync(env) ? env : null;
}

function readOr(path: string, fallback: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fallback;
  }
}

function rosterRows(dir: string): string[] {
  return readOr(join(dir, "ROSTER.md"), "")
    .split("\n")
    .filter((line) => line.startsWith("| t"));
}

// notify is a no-op without a UI (print and json modes). Print the text there so a headless run shows it too.
function say(ctx: { hasUI: boolean; ui: { notify: (m: string, t: "info" | "warning" | "error") => void } }, text: string, level: "info" | "warning" | "error" = "info") {
  if (ctx.hasUI) ctx.ui.notify(text, level);
  else console.log(text);
}

function openInbox(dir: string): string[] {
  const inbox = join(dir, "orchestrator", "inbox");
  if (!existsSync(inbox)) return [];
  return readdirSync(inbox).filter((f) => f.endsWith(".md")).sort();
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("fleet-status", {
    description: "Show a fleet's roster, open inbox events and orchestrator state",
    getArgumentCompletions: (prefix: string) => {
      if (!existsSync(fleetsRoot)) return null;
      // A fleet is a real directory with an orchestrator and no ARCHIVED marker (fleet skill § 10).
      // Symlinks are aliases of another fleet, so they are not offered twice.
      const names = readdirSync(fleetsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.isSymbolicLink())
        .map((d) => d.name)
        .filter(
          (n) =>
            n.startsWith(prefix) &&
            existsSync(join(fleetsRoot, n, "orchestrator")) &&
            !existsSync(join(fleetsRoot, n, "ARCHIVED")),
        );
      return names.length ? names.map((n) => ({ value: n, label: n })) : null;
    },
    handler: async (args, ctx) => {
      const name = args.trim() || undefined;
      const dir = fleetDir(name);
      if (!dir) {
        say(ctx, name ? `No fleet named ${name} under ~/.claude/fleets` : "No fleet: set FLEET_DIR or pass a name", "error");
        return;
      }
      const rows = rosterRows(dir);
      const inbox = openInbox(dir);
      const state = readOr(join(dir, "orchestrator", "STATE.md"), "(no STATE.md)").split("\n").slice(0, 6).join("\n");
      // An ended fleet keeps its folder with an ARCHIVED marker (fleet skill § 10); say so up front.
      const archived = readOr(join(dir, "ARCHIVED"), "").trim();
      const lines = [
        `fleet: ${dir.split("/").pop()}${archived ? ` (ARCHIVED ${archived})` : ""}`,
        `roster: ${rows.length} live row(s)`,
        ...rows.map((r) => `  ${r}`),
        `orchestrator inbox: ${inbox.length} unhandled`,
        ...inbox.slice(0, 5).map((f) => `  ${f}`),
        "state:",
        state,
      ];
      say(ctx, lines.join("\n"));
    },
  });

  pi.registerCommand("fleet-pack", {
    description: "Run the pack gate on a checkout (pack-check.sh) and show the result",
    handler: async (args, ctx) => {
      // Expand a leading ~ here: pi.exec does not run a shell, so ~ would reach the gate literally.
      const checkout = args.trim().replace(/^~(?=\/|$)/, homedir());
      if (!checkout) {
        say(ctx, "usage: /fleet-pack <checkout>", "error");
        return;
      }
      if (!existsSync(gate)) {
        say(ctx, `pack gate not found at ${gate}`, "error");
        return;
      }
      const r = await pi.exec(gate, [checkout], { timeout: 60000 });
      const out = (r.stdout + r.stderr).trim() || "(no output)";
      say(ctx, `${r.code === 0 ? "ready" : "not ready"} (exit ${r.code})\n${out}`, r.code === 0 ? "info" : "warning");
    },
  });
}
