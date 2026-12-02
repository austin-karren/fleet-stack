---
name: visual-screenshots
description: Attach a UI PR's captioned screenshots to the PR body with `gh --attach`, and the recipes for the toolkit extras (tracker comment, artifact page). Use when any UI PR needs its screenshots shown.
---

# Visual screenshots

Where screenshots go (default and toolkit): see `ui-pr-screenshots`.

Example: #5027 → `## Screenshots` with 8 attached shots.

1. Take every changed state, before and after, at key widths, light and dark. The full set stays in `~/Pictures/fleet-screenshots/<PR>-<task id>-<n>/`.
   After every capture, `ls` the exact path and read the size from the PNG header; a wrong agent-browser flag writes no file or one named `--full-page`.
2. Pick 6 to 10 representative states and copy them into a scratch folder next to the new body file.
3. Back up the body: `gh pr view N --json body -q .body > before.md`, then `test -s before.md`.
4. Write the new body: add or replace `## Screenshots` above any review-bot marker the repo uses (the pack's `comms` skill names it). Per image, a caption line (app, width, state, theme, before/after) above `![caption](./file.png)`. Keep existing Linear or artifact links as `Also:` lines. Lists, not tables.
5. Run `gh pr edit N --body-file <body> --attach './file.png#caption'`, once per image. gh rewrites each `./` ref to a `user-attachments` URL; refs resolve against the body file's folder.
6. Read the body back: no `](./` left, each `user-attachments` URL returns 200 `image/png` with `-H "Authorization: token $(gh auth token)"`, and the CodeRabbit region is byte-identical to `before.md`.

Done when every check in step 6 passes. No DM.

## Tracker comment (toolkit)

Upload each image with the Linear MCP `prepare_file_upload` and PUT the bytes at once (the signed URL lasts 60 s; one file at a time). Post ONE comment on the task (Linear: `save_comment`; GitHub: `gh issue comment`): a line naming the PR, then per image a caption line above its markdown. Check that `list_comments` shows each image in `attachments`. Link it as `Also: <issue url>#comment-<first 8 of the comment id>`.

## Artifact (toolkit)

One self-contained HTML page: title `<PR> <short name>`, one section per state with a caption and the PNG inlined as base64, under 16 MB (downscale to 1280 px). Publish with the Artifact tool and republish the same file on later rounds. A lane without the Artifact tool writes the HTML and emits `ARTIFACT <PR> <html path>`; the orchestrator publishes, links and DMs.
