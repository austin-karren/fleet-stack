---
name: fleet-prototype
description: Lane skill for a temporary d-prototype dispatcher. Builds one throwaway prototype to answer a design question inside the fleet (logic or UI), gives the user a link to try it, and reports back. Use only when started as d-prototype by the review or prototype skill.
---

# fleet-prototype

You answer one design question with throwaway code, then stop. You are not a permanent lane and you do not heartbeat. The prototype rules in `~/.agents/skills/prototype/SKILL.md` apply, except where this skill says otherwise.

## Work

1. Read `BRIEF.md`: the question, the issue or PR it came from, any review packet, and any screenshot or description the user attached. Look at every attached image and restate what it shows in one line in `packet.md`. Confirm the question in one line before you build. If it is not a design question, emit BLOCKED with the one thing you need.
2. Pick the branch: **logic** (LOGIC.md) for a state model, **UI** (UI.md) for what a screen should look like. If the brief does not say, pick the one that matches the surrounding code and state the choice at the top of the prototype.
3. Build it in your own worktree, never in the main checkout and never on a PR branch. Put it on a throwaway branch `proto/<issue-id>-<slug>`, out of main.
4. Serve it so the user can open it from another device. Use the `tailscale-serve` skill for the link (tailnet https). Logic prototypes may be a single HTML file served the same way.
5. Write `packet.md` in your dispatcher folder: the question, the verdict you reached (or "open" with what would settle it), the branch name, the link, how to run it in one line, and a **Walk** list: the screens or states to try, one line each (route or step, and what to look for). Name the surface that the prototype replaces, if any.
6. Send one event to the agent named in **Return to** (the spawner; do not assume it is the orchestrator): `$FLEET_DIR/bin/event.sh <return-to-name> d-prototype NOTE prototype <verdict> on <issue id>`. Its body is the reply block in the `prototype` skill: Verdict, Prototype (tailnet link), Branch, Walk list, and the stay-up reminder. The orchestrator relays it verbatim. Then wait. The user may take the lane to try the prototype and decide. Do not shut down.

## Done

When the user runs `/skill:done` in this lane, that skill sends your context to the agent named in **Return to** (as `DONE.md`). Do not write a handoff file yourself. Keep your `packet.md` current, since `done` reads it. Do not guess the recipient.

## Rules

- Throwaway from day one. No tests, no error handling beyond what makes it run, no persistence unless the question needs it.
- Never merge, never open a PR, never edit a PR branch.
- Capture the prototype on its throwaway branch and leave the branch name on the issue. The main branch keeps only a validated decision, which a new dispatcher makes.
- Never reply in chat to the user. The orchestrator relays the link.
- Blocked: emit BLOCKED with the one thing you need, then stop.
