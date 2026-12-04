---
name: review
description: "The user's one review skill for anything an agent produced: code (PR or branch), skills (fleet-stack or pack changes), walkthrough (hand-walk prep for a UI change), audit (adversarial read-only check), or planning (a plan or design doc). Running it spawns a temporary d-review dispatcher with that review's context, gets a short packet back, and shuts down only after the user's done. Use when the user asks to review anything an agent produced or plans."
---

# review

The user runs this. One skill covers every review type. A new `d-review` lane does the work and stays up until the user runs `/skill:done`. The lane never edits the work it reviews.

## Pick the type

Infer the type from the target. If it is unclear, ask one question with the options.

| Type | Target | Checks |
|---|---|---|
| **code** | a PR or branch | the issue's acceptance criteria, the repo's documented standards, scope, dependencies |
| **skills** | fleet-stack or pack changes (commits under `skills/`) | valid frontmatter, every referenced path exists, no rule contradicts another skill, event verbs match `EVENTS.md`, `~/.agents/skills` links resolve, scope of each commit |
| **walkthrough** | a UI change that the user will walk by hand | stage and commit, the walk cases in order, what to watch, known trade-offs |
| **audit** | code or a surface, read only | adversarial: security, authz, money paths, crashes. Report findings; fix nothing. Security findings go to the user before anything is filed |
| **planning** | a plan, spec or design doc | goal, scope, gaps, unstated assumptions, open decisions, what would change the plan |

`walkthrough` is also part of `code` when a PR needs a hand walk. Then the packet has both sections.

## Load the checker for the type

This skill routes; the checks live in other skills. Load the one for the type before you review:

- **code** → the `code-review` skill (`~/.agents/skills/code-review`). It runs the two axes, Standards and Spec, in parallel lanes; `fleet-review` step 2 says how a lane uses them.
- **skills, walkthrough, audit, planning** → the checks in the table above, applied by `fleet-review` in a lane.

In a lane, `fleet-review` owns the packet format and `code-review` owns the axes.

## Run (orchestrator, or the user's session)

1. **Inputs.** The target (issue link, PR number, commit range, or doc path), the type, and anything the user said (a concern, "walk it"). If the target or type is missing, ask for it and nothing else.
2. **One at a time, overwrite.** Only one `d-review` exists. If an old one is still there (`herdr-app ls` lists `tb-d-review`, or `hc get d-review` is not `gone`), archive its `packet.md`, `BRIEF.md`, `log.md` to `dispatchers/d-review-archive/<target>/`, kill it (`hc kill d-review`), close tab `tb-d-review`, and `wt remove review-<name> -D --foreground` its worktree. Then spawn a fresh lane with new context. Do not reuse an old lane's context.
3. **Brief.** Write `$FLEET_DIR/dispatchers/d-review/BRIEF.md`: the type, the target, its acceptance criteria or goal, the head sha or commit range, the stage link if a walk is planned, and everything the user said. Add a **Return to** line naming the spawning agent and its hc address. Write `START.md`: "Run `/skill:fleet-review` as `d-review`."
4. **Spawn.** The dispatcher block in `workflow/SPAWN.md`, label `Review`. For code and walkthrough, the worktree is a `review-<name>` branch at the PR head (SPAWN.md), never committed, never pushed. For skills, it is a `review-<name>` branch at the fleet-stack head. The lane never commits. Model: the lane model the fleet's `orchestrator/STATE.md` names, thinking low.
5. **Wait** for the lane's NOTE. Read `dispatchers/d-review/packet.md`. Do not shut the lane down: the user may take it for a manual session.
6. **When the user runs `/skill:done`** in the lane, the context comes back to you as `DONE.md`. Act on what it asks (a new dispatcher, a board item, a prototype run), then shut the lane down: `hc kill d-review`, remove the d-review roster row, close tab `tb-d-review`, `wt remove review-<name> -D --foreground` its worktree, log the teardown in `orchestrator/log.md`.

## Prototype needed

A `Prototype needed` verdict names one design question. Answer it with a temporary `d-prototype` lane, the same way `d-review` runs:

1. **One at a time, overwrite.** Only one `d-prototype` exists. If an old one is still there (`herdr-app ls` lists `tb-d-prototype`, or `hc get d-prototype` is not `gone`), archive its `packet.md`, `BRIEF.md` and `log.md` to `dispatchers/d-prototype-archive/<question>/`, kill it (`hc kill d-prototype`), close tab `tb-d-prototype`, and `wt remove "proto/<issue-id>-<slug>" -D --foreground` its worktree. Never reuse an old lane's context.
2. **Brief.** `$FLEET_DIR/dispatchers/d-prototype/BRIEF.md`: the question in one line, the issue or PR it came from, the review packet path, and every screenshot or description the user attached. Add a **Return to** line naming the spawning agent and its hc address. `START.md`: "Run `/skill:fleet-prototype` as `d-prototype`."
3. **Spawn.** The dispatcher block in `workflow/SPAWN.md`, label `Prototype`, on a throwaway branch `proto/<issue-id>-<slug>`; the lane model from the fleet's `orchestrator/STATE.md`. The lane never opens a PR.
4. **Relay** its NOTE verbatim (the reply block in `fleet-prototype`). The lane stays up until the user runs `/skill:done` in it; then tear it down as for `d-review`.

## Reply to the user (keep it to this)

The `d-review` lane writes this block in its NOTE body. The orchestrator relays it verbatim. Only the lines that apply to the type appear.

```
Review (<type>): <target and title>, at <sha or range>
Verdict: <Accepted | Accepted for walk | Needs changes | Prototype needed | Findings | Open questions>
Stage: <url> (sign-in <url>)         [walkthrough only]
Chat with: d-review for the review handoff. <owner dispatcher from ROSTER.md> owns the work.
Walk: <app surfaces to walk, one line each>   [walkthrough only]
Findings: <count, and the top one in a line>   [audit only]
Conditions: <one line each, max three>

d-review has the packet and stays up. Run /skill:done in it when you're finished.
```

No other sections. The full packet stays in the file.
