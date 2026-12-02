# Global instructions

These rules apply to every agent on this machine, whatever tool runs it. Each tool reads this
file through its own thin adapter (Claude Code reads `~/.claude/CLAUDE.md`, a link to it).

Task-specific rules live in skills under `~/.agents/skills/`. Add a new rule to a skill. Only a
rule that applies to every task belongs in this file.

## Example rule

- Never force-push a shared branch. Catch up with `git merge origin/main`; undo with a new commit.
