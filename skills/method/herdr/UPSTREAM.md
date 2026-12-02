# Upstream

Vendored from https://github.com/herdrdev/herdr.git (`skills/herdr/SKILL.md`). The skills CLI (vercel-labs/skills) installed it, and it is recorded in `~/.local/state/skills/.skill-lock.json`.

`skills update` (or `skills add ... -g`) rewrites `~/.agents/skills/herdr` and would replace the link with a fresh dir. Do not run it globally for this skill.

To update on purpose: review `git diff` after the copy, then commit.

    t=$(mktemp -d); git clone --depth 1 https://github.com/herdrdev/herdr.git "$t"
    rsync -a --delete --exclude UPSTREAM.md "$t/skills/herdr/" ~/fleet-stack/skills/method/herdr/
