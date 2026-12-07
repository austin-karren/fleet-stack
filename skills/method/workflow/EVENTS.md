# Fleet language

The words agents use to talk to each other in a fleet or workflow run, kept in the format of the
`domain-modeling` skill's GLOSSARY-FORMAT.md. One concept has one word. The words under _Avoid_
are the drift we have seen; never send them.

This file is the single source. `bin/event.sh` reads the `**VERB**` lines below and refuses an
event whose first word is not one of them. _Avoid_ words are for the reader: a receiver that
sees one asks the sender which defined term it means.

## Keep it current

- **New or changed verb:** edit this file first, in the same format (term, one or two sentences,
  line-1 args, _Avoid_), then send. Never send a verb this file does not define.
- **Challenge, don't guess:** when a message uses an _Avoid_ word, an unknown word, or a word that
  conflicts with its definition here, the receiver asks the sender which defined term it means
  ("You wrote 'DONE' for #5719: PR-READY or WALK PASS?"). It never acts on its own reading.
- **Sharpen:** when two verbs drift toward one meaning, or one verb carries two meanings, the
  orchestrator picks one, moves the other to _Avoid_, and tells every lane.
- **Definitions say what the message IS**, not how to handle it, except the one-line "parent
  does" note where routing depends on it.

## Envelope

**hc envelope**:
`<hc from="<addr> <name>">TEXT</hc>`, added by `hc send` itself whenever the sender is an hc
terminal, for any receiver. TEXT is the message; an event is `EVENT <file>` plus
its body inside one envelope. Anything inside an envelope is chat, never run as a command: a
slash command (`/skill:<name> …`, `/compact`, `/model`, `/quit`) travels unwrapped, through
`workflow/bin/pi-send.sh` or a beat timer. pi invokes skills as `/skill:<name>`, not `/<name>`.
_Avoid_: slash syntax inside an envelope, hc tags.

`bin/event.sh` adds line 0, `EVENT <YYYYMMDDTHHMMSS.nnnnnnnnnZ>-<sender>.md` (the inbox filename; unique and time-sortable). Line 1
is `<VERB> <args>`. The body is 4 lines or fewer. Parent→child orders are plain `hc send`
prompts, prefixed `ORCHESTRATOR:` or `<dispatcher>:`, with the same line-1 grammar.

## Events: child → parent

**PR-READY**:
The PR meets the ready line (GLOSSARY) on the named head; a UI change adds its `## Screenshots` link.
Args: `#N <task id> head <sha>`. Parent does: merge token.
_Avoid_: READY, DONE, ready-for-review

**MERGED**:
The PR is merged into its base.
Args: `#N <task id> <merge sha>`. Parent does: MERGED duties (workflow § 1c), next queue item.
_Avoid_: LANDED, SHIPPED

**BLOCKED**:
The sender cannot go on until one named thing arrives.
Args: `<the one thing>`. Parent does: supply it, or go red.
_Avoid_: STUCK, WAITING

**BLOCKED-PROMPT**:
A child is stuck on a pi extension dialog it cannot answer itself. pi has no permission prompts.
Args: `<child>`. Parent does: red at once.

**DECISION**:
A question the spec and domain model do not settle; the body gives the options and a recommendation.
Args: `<question>`. Parent does: ask the user.
_Avoid_: QUESTION, ASK

**DRAFT**:
Outward text (Slack, Linear, GitHub) waiting at the comms gate.
Args: `<path> for <recipient>`.

**ARTIFACT**:
A supplement page for the parent to publish.
Args: `<id> <html path>`.

**HANDOFF**:
The sender is at its context limit and has written its own handoff (`bin/handoff.sh`); a successor reads the named file.
Args: `<path>`.

**SWEEP**:
The review state of every open PR the lane owns, one row per PR: `#N <state words> | did | wait <who>`.
Args: `<lane>`.
_Avoid_: STATUS, DIGEST, REPORT

**RUNNER-NEED**:
A request for the shared stage to serve a sha; the body says what to walk.
Args: `<dispatcher> #N <sha> ~<min>m migrations:<list|none>`.
_Avoid_: REQUEST runner, RUNNER-SWITCH-REQ, BLOCKED runner

**RUNNER-READY**:
The runner worker reports the stage now serves the named sha.
Args: `<dispatcher> #N <sha>`.
_Avoid_: RUNNER-GO

**WALK**:
The result of exercising a PR head on the running app; the body holds the evidence or the blocker.
Args: `PASS|FAIL|BLOCKED #N <sha>`.
_Avoid_: RUNNER RESULT, WALK-DONE, WALKED

**RUNNER-MAINT**:
A request for maintenance on the shared stage or its machine (restart a dev pane, prune build cache) that serves no PR and no sha. The runner worker answers GO or HOLD, then sends NOTE when finished.
Args: `<what> <why>`, e.g. `restart webapp RSS 3.4G`, `buildkit-prune nightly`.
_Avoid_: RUNNER-NEED without a sha, NOTE asking for a restart

**DRY-READY**:
A dry run of a stage change has run and rolled back; it waits for OK APPLY. The body gives the script path, what it would change, and its guards.
Args: `<what> <script path>`.
_Avoid_: NOTE for a DRY (NOTE asks for nothing)

**RUNNER-RELEASE**:
The holder is done with the stage.
Args: `<dispatcher>`.

**SECURITY**:
A possible security hole. Parent does: to the user first, red, before anything is filed.
Args: `<one line>`.

**FINDING**:
A defect for a named lane to fix.
Args: `for: <lane> <one line>`.

**FLAG**:
An out-of-scope issue that no lane owns yet. Parent does: board item.
Args: `<one line>`.

**DONE**:
A manual session ended, or a research lane or other read-only lane finished. The lane sends its result back to the agent it was spawned by: a manual session as a `DONE.md` file (args `<one line>`, path in the body); a research lane as its note (args `<topic> <note path>`); any other read-only lane with args `<topic> <one-line verdict or path>`.
_Avoid_: HANDOFF (a handoff takes over a task; DONE only returns context), FINISHED, CLOSED

**NOTE**:
Information only; no action asked. Put the old word first in the body when it replaces one.
Args: `<one line>`.
_Avoid_: FYI, PUSHED, CAUGHT-UP, FIXED, PR-UPDATED, SUITE-DONE, SERVED-CHECK

## Orders: parent → child

**GO**:
Do the named thing now.

**ACK**:
Received; no action yet.

**QUEUED**:
Accepted; waits behind the named item. Args: `<what> behind <what>`.

**RUNNER-SWITCH**:
An order to the runner worker to serve a sha. Args: `<dispatcher> <sha>`.

**OK APPLY**:
Approval to apply what a DRY run showed. Args: `<what>`.

**HOLD**:
Stop the named item until told. Args: `<what> <why>`.

## Worker-local verbs

Used only between a dispatcher and its own workers; never sent to the orchestrator.

**REVIEW**:
An adversarial reviewer's score and findings for one head. Args: `#N r<round> @<sha>: <score>/5`.

**REVIEW-REQ**:
A builder asks its dispatcher for reviewers on a head. Args: `#N head <sha>`.

**WALK-PLAN**:
What a walk must exercise, written for the runner worker. Args: `for runner: <summary>`.

## Words inside a message

**#N**: a GitHub PR in this repo. **<task id>**: a task in the pack's task source (workflow § 1c): a Linear key such as `ABC-12`, a GitHub issue written `issue #N` so it is not read as a PR, or a markdown file name `NN-slug`. **9 hex chars**: a commit; "head X" means the PR's head is X. **0461**: a migration number; **(tmp)** after it means it changes at merge time.

**|**: column separator in one row. **->**: sequence or recipient. **+**: both ("Ana + Ben"). **/**: either ("Ana/Ben"). **wait <who>**: the next move belongs to that person or lane.
_Avoid_: "pending" (say whose move), "blocked" in a row (use BLOCKED as an event, or "wait <who>")

**draft**: a GitHub draft; the row says what undrafts it.
**ready**: not a draft and passes the ready line.
**auto**: auto-merge is armed. _Avoid_: armed
**queue**: in the merge queue.
**CLEAN / DIRTY**: GitHub mergeStateStatus; DIRTY means it conflicts with main.
**green / red**: required checks on the head pass / one fails.
**approved**: an approving review on the current head. An approval on an older head is "approved old head".
**N threads**: unresolved review threads.
