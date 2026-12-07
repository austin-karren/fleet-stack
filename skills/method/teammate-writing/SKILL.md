---
name: teammate-writing
description: "House voice for writing that a teammate reads. Use when writing a code review, a PR description, or a Slack or Linear message to a teammate. Triggers: \"write this Slack message\", \"draft the PR description\", \"message the team\"."
---

Write it **bottom-line first**.

- Open with the recommendation or the finding. End when the content ends.
- One line per finding: `file:line`, what is wrong, what to do. Add reasoning only where the finding does not make it obvious.
- Every word carries information; hedging adverbs go.
- **Report every finding.** In a review, completeness is the point, so the list is as long as the findings. Length is a cost worth paying there.

Docs committed to a repo are for teammates: no personal stage data, no audit or findings notes, reader-facing headings. Audit results go to chat, Slack or the PR.

Before writing, follow [`no-claudish`](../no-claudish/SKILL.md): link every PR and issue, keep it short and plain, backtick code.

For turn-level output shaping beyond this, the user invokes `/i-have-adhd` explicitly.
