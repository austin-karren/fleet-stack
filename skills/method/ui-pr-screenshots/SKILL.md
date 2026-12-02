---
name: ui-pr-screenshots
description: "Where a UI PR's screenshots go — attached on the PR itself under `## Screenshots` by default, plus a tracker comment, tracker document or Claude artifact only from the toolkit, with a Slack DM per artifact. Use whenever you open or update a PR that changes UI, or publish any Claude artifact."
---

# UI PR screenshots

This skill holds the rule; other skills point here. Read with: the repo's PR-body skill, if its pack names one (`pr` by default), `workflow/PUBLISHING.md` § PR bodies (CodeRabbit marker), and `teammate-writing` / `no-claudish` (voice).

## Default: attached on the PR

Every UI PR carries captioned before/after screenshots in its own body, under `## Screenshots`, above the CodeRabbit `<!-- This is an auto-generated comment` marker. Upload them with `gh pr edit N --body-file <body> --attach '<file>#<caption>'` (gh 2.103.3+), recipe in `visual-screenshots`. No DM.

## Toolkit: add only when it earns its place

Each toolkit link goes on a secondary `Also:` line under `## Screenshots`, below the attached images. Keep any existing Linear or artifact link the same way.

- Complex issue, or a reviewer outside GitHub needs the shots -> a tracker comment on the task (`visual-screenshots` § Tracker comment).
- A flow the user should click through -> a tracker document (`visual-walkthrough`).
- Documentation of a feature -> a tracker document or an artifact.
- Live iteration with an agent -> `prototype`.
- Feature-branch UI PR -> an artifact, by the deterministic test below.

### Artifact test for feature-branch UI PRs

Run:

```
gh pr view N --json baseRefName,headRefName -q '.baseRefName+" "+.headRefName'
gh pr diff N --name-only
```

Add an artifact only when BOTH are true:
- base starts with `feature/`, OR base is `main` and head starts with `feature/`
- at least one changed path matches `^apps/[^/]+/src/(components|routes)/` or `^packages/ui/`

When the test passes: build and publish the page per `visual-screenshots` § Artifact, link it on an `Also:` line, and DM the user.

## DM per artifact

For every artifact published (UI PR or not), send the user one top-level Slack DM with `~/.agents/bin/fleet-notify "<message>"`. Only when `~/.agents/bin/fleet-notify` is missing (no core pack provides it) or exits 3 (not configured: no env file, no token or no `FLEET_SLACK_USER`), fall back to the Slack MCP `slack_send_message` to the user id named in `~/.config/fleet/slack-bot.env`; never put that id in a skill. The message:

`Artifact to share: <title> <artifact url> (for <PR link or purpose>)` — the PR link in the tracker's review form (the pack's `comms` skill names it).

the user opens org access from each artifact's Share menu; the DMs are his to-share list. A republish needs no new DM.
