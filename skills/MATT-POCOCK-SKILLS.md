# Matt Pocock skills

Skills copied from https://github.com/mattpocock/skills. Agents ignore this file (they load only `*/SKILL.md`).

- **Copies:** `~/fleet-stack/skills/<bucket>/<name>/`. The user's edits go here.
- **Links:** `~/.agents/skills/<name>` points at the copy, or is an overlay dir whose `UPSTREAM.md` points into the copy. `~/.claude/skills/<name>` points at `~/.agents/skills/<name>`.
- **Pristine upstream:** `~/.agents/vendor/mattpocock/skills`. The pin is tracked in `~/fleet-stack/vendor/mattpocock/PIN`.

To update, or to install some of these skills into a repo, run `/skill:sync-mattpocock-skills`. Copying upstream over the copies by hand loses the user's edits and overlays.

Run `~/.agents/bin/mattpocock-skills status` for the current pin and the list of edited skills.
