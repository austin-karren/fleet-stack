---
name: sync-mattpocock-skills
description: Update Matt Pocock's skills from upstream without losing local edits or overlays, or install some of them into a repo.
disable-model-invocation: true
---

`~/.agents/bin/mattpocock-skills` does the work. Its header comment holds the layout. The pin (`~/fleet-stack/vendor/mattpocock/PIN`, tracked) is the upstream commit the user's copies are based on. His local edits are the diff between his copies in `~/fleet-stack/skills/` and the pristine pin. Every upstream change is a **proposal** until the user says yes.

## Update

1. Run `~/.agents/bin/mattpocock-skills sync`. It fetches upstream and is a dry run. Done when you have its full output.
2. Summarise for the user, in this order:
   - **Conflicts**: each skill, each file, and both sides. Show the user's change (`diff` the copy against `~/.agents/vendor/mattpocock/skills/<bucket>/<name>` at the pin) beside the upstream change (`sync --diff <name>`).
   - **Removed** and **deprecated** skills he has installed. The CHANGELOG entry that removed each one names its replacement.
   - **Added** skills, one line each from the CHANGELOG.
   - **Changed** skills: the CHANGELOG lines that touch them, grouped by skill. Count the rest.

   Done when every skill in the sync output is in the summary or in a count.
3. Wait for the user's OK. He picks which skills to `--add`, which to `--drop`, and how to settle each conflict.
4. Settle each conflict before you apply:
   - **Edited copy** (for example the `--out <path>` sentence in `handoff`): hand-merge the copy so it equals upstream plus the user's edit. Show him the merged file. Pass `--resolved <name>`, and the apply leaves that copy as you merged it.
   - **Overlay** (the core pack's `skills/overlays/<name>`, linked from `~/.agents/skills/<name>`, with `UPSTREAM.md`): read the new upstream files beside the overlay `SKILL.md`. Fix the overlay if upstream now covers or contradicts it. Pass `--resolved <name>`, and the apply updates the copy under the overlay.
5. Run `sync --apply` with the flags from steps 3 and 4. It refuses to run while any conflict is unresolved. It bumps the pin only when it succeeds. Done when a second `sync` reports zero changed and zero conflicts.
   - After applying, run `python3 scripts/check-plugin.py` (from the fleet-stack checkout) and re-neutralise any upstream text that trips the harness-word gate, keeping the edit in the promoted copy.
6. New skills get `~/.agents/skills/<name>` and `~/.claude/skills/<name>` links from the apply. Check each one with `ls -L`.
7. Show the user `git -C ~/fleet-stack status` and the diff. He commits.

## Install into a repo

`mattpocock-skills install <repo> <skill>...` is a dry run. `APPLY=1` writes. It copies the pristine pin into `<repo>/.agents/skills/<name>`, and links `<repo>/.claude/skills/<name>` to it. A repo copy that differs from the pin is shown and left alone, because it may carry team edits.

A repo with a remote is a team repo. The install goes onto a local branch (`--branch`, default `mattpocock-skills/<pin>`) and stops there. Pushing and the PR are the user's call. In a team repo, a new skill also needs `generate-skill`, a team discussion, and a maintainer's sign-off.
