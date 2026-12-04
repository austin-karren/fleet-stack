# <name>-pack — core pack

Private. Your layer on [fleet-stack](https://github.com/austin-karren/fleet-stack): the rules,
skills and tools that are true of you and this machine, whatever repo a fleet runs on.
Registered as `[core]` in `~/.agents/projects.toml`; `~/fleet-stack/install.sh` links it in.

A fleet reads this README once per start as your standing preferences. Keep the next section
short and true.

## Preferences

- Model for lanes: `<provider>/<model>` (pi's id; say otherwise per fleet).
- Worker model (optional): a cheaper id for mechanical work a brief marks as such.
- `sweep_model:` (optional): a model id for the sweep worker; set it only to run the sweep on a provider independent of the lane model, so a usage limit on the lanes does not also stop the watcher.
- `compact_at:` 150000 (context tokens; a lane compacts once at the next boundary past this, then hands off).
- Reviews: every PR gets a `review` before it merges.
- Reports: digest first, detail below.

## Layout

```
AGENTS.md              rules for every agent on this machine  -> ~/.agents/AGENTS.md, ~/.claude/CLAUDE.md
bin/                   your tools                              -> ~/.agents/bin/<file>
skills/<name>/         your skills, any layout under skills/  -> ~/.agents/skills/<name>
skills/overlays/<name>/  your replacement for a fleet-stack skill of that name (see overlays/README.md)
```

A skill that is true of one repo does not belong here: it goes in that repo's pack.
