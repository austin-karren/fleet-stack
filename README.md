# fleet-stack

A method for running fleets of coding agents, as skills any agent tool can read. One
orchestrator grants and relays; dispatchers run queues on worktrees; workers build, review and
walk. The skills say who may do what, in what words, and what counts as done.

fleet-stack holds the **method** only. Anything true of one machine or one repo lives in a
**pack**: your **core pack** (your rules, your personal skills, your tools) and one **project
pack** per repo (that repo's procedures and choices). Packs are private; fleet-stack links into
them and never reads them into git.

```
skills/method/        fleet, workflow, review, tdd, prototype, done, handoff, herdr, …   (26)
skills/engineering/   wayfinder, triage, grill-with-docs, codebase-design, setup-pre-commit, …  (25)
pi-extensions/        /fleet-status and /fleet-pack for pi (hot reload with /reload)
install.sh            links everything into ~/.agents, ~/.claude and ~/.pi (--check, --dry-run)
scripts/check-plugin.py   the gate: manifests, frontmatter, leaks
examples/core-pack/   a core pack to copy
```

Thirty-two of the skills are Matt Pocock's ([mattpocock/skills](https://github.com/mattpocock/skills),
MIT), pinned in `vendor/mattpocock/PIN` and updated with `/skill:sync-mattpocock-skills`. The rest
are the fleet method. Third-party notices: [THIRD-PARTY.md](THIRD-PARTY.md).

## Install

What the method runs on. The installer needs only the first row; a fleet needs them all.

| Tool | Used for |
| --- | --- |
| `git`, `python3` 3.11+ (`tomllib`) | the installer and the gate |
| `jq` | the fleet scripts (`workflow/bin/*`) |
| [pi](https://github.com/earendil-works/pi) | every lane is a pi session; `/fleet-status` is a pi extension |
| [herdr-app](https://github.com/herdrdev/herdr) with `hc` | terminals for lanes, events between them, the sidebar |
| [worktrunk](https://github.com/max-sixty/worktrunk) (`wt`) | one worktree per dispatcher |
| `gh` | PRs, merges, GitHub issues as a task source |
| `systemd --user` | heartbeat timers (`systemd-run`) |
| `gum` (optional) | a nicer installer prompt |

Linear as a task source needs the Linear MCP server in pi; a tailnet link for a walkthrough needs `tailscale`.

```
git clone https://github.com/austin-karren/fleet-stack ~/fleet-stack
~/fleet-stack/install.sh
```

One script. It shows what it will link, asks once, and links: every skill into `~/.agents/skills`
(and `~/.claude/skills`), the pi extension into `~/.pi/agent/extensions`, `bin/` into
`~/.agents/bin`, then your core pack and each project pack from the registry
`~/.agents/projects.toml` (a template is written on the first run). Every entry is a symlink,
so `git pull` is the update and `/reload` picks it up in pi. A real file at a destination is
never replaced; links into these repos that no longer resolve are removed.

```
./install.sh --dry-run   # the plan, nothing changed
./install.sh --check     # verify this machine; exit 1 on any wrong, missing or stale link
./install.sh --yes       # no prompt
```

pi can also load it as a package: `pi install https://github.com/austin-karren/fleet-stack`. That
gives pi the skills to read and `/fleet-status`; it links nothing into `~/.agents`, so the
fleet scripts (`~/.agents/skills/workflow/bin/*`) and packs are not there. To run a fleet, clone
and run `install.sh`. Do not do both, or each skill loads twice. Claude Code: `/plugin install fleet-stack@austin-karren`
(validated, otherwise untested).

## Packs

The registry `~/.agents/projects.toml`:

```toml
[core]
pack = "~/my-pack"                              # any name; indexed as the core

[my-repo]
remote = "https://github.com/me/my-repo"        # matched against the checkout's origin
pack = "~/project-packs/my-repo-pack"           # by convention <repo>-pack
```

**Core pack.** Your layer on the method: `AGENTS.md` (rules for every agent on this machine),
`bin/` (your tools), `skills/` (your own skills, in any layout), and `skills/overlays/<name>/`
(your replacement for a fleet-stack skill of that name, with an `UPSTREAM.md` that links to the
original). `install.sh` links the core after fleet-stack: an overlay replaces, anything else with
a fleet-stack name is skipped and reported. A fleet reads the core's README once per start as
the user's standing preferences (`fleet` § 1). Template: [`examples/core-pack/`](examples/core-pack/).

**Project pack.** What a fleet needs to run one repo: `choices.md` (task source, stage, comms,
sync, board, permanent lanes), `facts.md` (generated), `PROJECT.md`, and `skills/` for that
repo's procedures. `workflow/bin/pack-check.sh <checkout>` scaffolds a missing pack and
refuses to spawn until every choice is filled. A pack skill is linked under its frontmatter
name, so a brief names it like any other skill.

## One prompt away

Paste these into your agent. Each one points at the script or template that does the work.

**Make my core pack**

> Read `~/fleet-stack/README.md` § Packs. Copy `~/fleet-stack/examples/core-pack` to
> `~/<name>-pack` (ask me for the name; it can be anything), `git init` it as a private repo,
> then add to `~/.agents/projects.toml` a `[core]` table whose one key is
> `pack = "~/<name>-pack"` (two lines, as in README § Packs). Ask me for my
> global rules and write them into its `AGENTS.md` (follow the `writing-for-agents` skill). Run
> `~/fleet-stack/install.sh --yes`, then `--check`, and show me the output.

**Make a pack for this repo**

> I just cloned this repo. Run `~/.agents/skills/workflow/bin/pack-check.sh "$PWD"`. If it says
> the remote is not registered, add a row to `~/.agents/projects.toml` named after the repo,
> with its origin URL and `pack = "~/project-packs/<repo>-pack"`, `git init` that directory as a
> private repo, and run the check again. It scaffolds the pack and lists the open choices in
> `choices.md`; ask me each one (the valid values are in the file and in `workflow/SKILL.md` § 1
> and § 1b), fill them, and re-run until it prints `ready`. Then `~/fleet-stack/install.sh --yes`.

**Run a fleet**

> `/skill:fleet <task ids…> --dispatcher workflow --auto` in the repo's main checkout.

## Add a skill

Put it in `skills/method/` (the fleet method) or `skills/engineering/` (how code gets built),
name the folder after its frontmatter `name`, add it to both manifests (`package.json`
`pi.skills` and `.claude-plugin/plugin.json`), and run the gate and the installer:

```
python3 scripts/check-plugin.py
./install.sh --yes
```

`check-plugin.py` fails on a manifest that disagrees with the tree, a frontmatter pi cannot
parse, and any leak: Slack ids, tailnet hosts, email addresses, and every word in
`~/.config/fleet-stack/leak-words` (company, product and teammate names live there, one regex
per line, never in the repo). A skill that is true of one repo goes in that repo's pack; one
that is true of you goes in your core pack.
