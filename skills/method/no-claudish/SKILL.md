---
name: no-claudish
description: "Rules for any message a teammate reads (Slack, Linear, GitHub comments, PR bodies) — link every PR and issue, write short plain sentences instead of \"claudish\", and put code in backticks. Use whenever drafting or sending one. Triggers: \"clean up this message\", \"make this sound human\", \"send this to the team\"."
---

# No claudish

"Claudish" is the user's word for over-explaining: too many words, framing, and hedges, until the message is hard to read. Teammates skim. Write what the user would type himself.

## 1. Link every reference

- A GitHub PR or issue gets its full URL: `#123 https://github.com/<owner>/<repo>/pull/123`. A bare `#4547` in Slack is not clickable.
- A Linear issue gets its URL: `ABC-12 https://linear.app/<workspace>/issue/ABC-12`.
- Link it the first time it appears in the message.

## 2. Plain and short

- 2–4 sentences for a DM. Say the ask in the first or last line.
- Open on the point itself, in plain words; skip any lead-in sentence about the message.
- Plain text in a DM. Use a list only for a list of PRs.
- Evidence and caveats go to the user in chat, not into the teammate's message.

## 3. Code formatting

- A single identifier, table, file, command or error name goes in single backticks: `raw_orders_v1`, `SchemaDriftError`, `pnpm db:seed`.
- A multi-line command, query or snippet goes in a triple-backtick block.

Example:

> Hey Sam, my stage's sst deploy keeps failing on an Iceberg `SchemaDriftError` for `raw_orders_v1` (5 undeclared columns). Is there an expand/contract migration I should run, or does main need a fix?
