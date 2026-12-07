---
name: code-comments
description: "Decide what goes in a code comment, JSDoc, the commit, or an ADR. Use when writing or reviewing a comment, or when tempted to explain a change inside the code. Triggers: \"should this be a comment?\", \"add a comment here\", \"document this\"."
---

Code **self-describes**: names, types and structure carry the meaning. A comment is the exception, kept for the one thing the code cannot say.

Put each kind of text where it belongs:

| Text | Home |
|---|---|
| What the code does | The code: rename, extract, retype until it reads plainly |
| Why this line is surprising (a hidden constraint, a workaround, a non-obvious invariant) | A short comment on that line |
| How a function is used: contract, params, return, throws | JSDoc on the function, where a human reader gains from it |
| What changed, which issue asked for it, why it was done now | The commit message and PR body |
| Architecture and design history, options weighed, the decision | An ADR, written through the `domain-modeling` skill |
| How another file or module behaves | Nowhere here: it goes stale the moment that file changes |

A comment is done when it describes only its own line or function, carries no issue ID or change story, and is still true after the next unrelated commit.
