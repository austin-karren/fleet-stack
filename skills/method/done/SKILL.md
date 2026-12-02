---
name: done
description: End a manual session and return its context to the agent that spawned it. Deterministic. Use when the user says he is done with a lane (d-review, d-prototype, or any worker or dispatcher he took over).
disable-model-invocation: true
---

# done

The user runs this in the lane he is done with. It returns the session's context to the agent that spawned the lane, then stops. It does not take over the task and it does not decide what happens next.

## Where it goes (first match wins)

1. **A lane with a Return to line.** If the lane's `BRIEF.md` has a `Return to:` line (d-review and d-prototype always do), send there. The line names the agent and its hc address.
2. **A worker.** No Return to line, and the lane is a worker (its `BRIEF.md` names a parent dispatcher). Send to that dispatcher.
3. **A dispatcher.** No Return to line and no parent. Send to the orchestrator (`orchestrator/HC_ADDR` in `$FLEET_DIR`).

If none of the three can be read, stop and say so. Do not guess a recipient.

## What it sends

Write `$FLEET_DIR/dispatchers/<lane>/DONE.md`:

```
Done: <lane> on <issue or PR, one line>
What happened: <what the user did by hand, a few lines>
Verdict: <accepted, changes needed, prototype needed, or open>
Next: <what the recipient should do, or "none">
```

If the notes do not fit in a few lines, write them to a file under `$TMPDIR` (else `/tmp`) named `done-<lane>-<date>.md` and put that path in `DONE.md`.

Then write the event file and send it. `event.sh` takes a file, never inline text, and its first
line must start with the verb:

```
ev=$(mktemp)
{ echo "DONE <lane> on <issue or PR, one line>"; echo "$FLEET_DIR/dispatchers/<lane>/DONE.md"; sed -n '2,5p' "$FLEET_DIR/dispatchers/<lane>/DONE.md"; } > "$ev"
$FLEET_DIR/bin/event.sh <recipient> <lane> "$ev"
```

`DONE` is a verb in `workflow/EVENTS.md`. The recipient reads the path on line 2 for the full note.

## Then stop

Do not start new work. Do not edit the PR or the prototype branch. The recipient reads `DONE.md` and decides (a new dispatcher, a board item, a teardown). The lane stays up until the recipient shuts it down.
