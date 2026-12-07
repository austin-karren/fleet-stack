---
name: coderabbit-triage
description: "Triage CodeRabbit review comments before acting on any of them. Use when a PR has CodeRabbit findings, nitpicks or threads to answer, or when driving a PR to green past CodeRabbit. Triggers: \"CodeRabbit flagged\", \"handle the review comments\", \"the bot left nitpicks\"."
---

A CodeRabbit comment is a **second look**: a prompt to read the code again and maybe improve it. It is an AI's opinion, with less precedence than any instruction from the user. It often misses context, over-corrects, or over-indexes on one detail, and its nitpicks are the weakest part of it.

Taste ranks: the user's code, then Claude Code's, then CodeRabbit's. Keep the code's existing style when CodeRabbit proposes a different one.

## Steps

1. **Check whether the PR is approved.** Read `latestReviews` on the head. A human `APPROVED` makes every push expensive, because a push dismisses the approvals. Done when you know whether an approval exists.
2. **Verify each finding against context.** Read the lines it cites plus the surrounding code, docs and PR intent. Done when every finding has a verdict:
   - **defect**: the code is wrong or unsafe as written.
   - **improvement**: the code is correct, but the suggestion makes it clearly better by the user's taste.
   - **dismiss**: wrong, already handled elsewhere, or taste only.
3. **Act on each verdict.**
   - defect or improvement, PR not approved: fix it, push, then reply with the commit SHA and resolve the thread.
   - defect or improvement, PR approved: ask the user first. Name the finding, your verdict and the cost (the approvals reset). Push only after he says yes.
   - dismiss: reply on the thread with the one-line reason and resolve it. Leave the code as it is.
4. **Re-count.** Done when every CodeRabbit thread on the head has a reply and is resolved, or is waiting on the user's answer from step 3.
