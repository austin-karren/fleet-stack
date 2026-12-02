# Publishing outward artifacts

## Read back what you published

A PR comment, an issue body, a message to a person is read back after writing and confirmed
to render as intended. A zero exit code is not evidence. The way this bites: `gh api -f
body=@file` sends the literal string `@file`, because `-f` is a plain string field; only `-F`
expands `@file`. Prefer `gh api --input <json-file>` for long bodies — the whole payload as
JSON, no flag semantics.

## Report shape

Anything a human reads outward leads with a **digest**: the verdict in a line, then findings as
a short list or small table, one line each, naming the file. The **detail** goes below, under a
heading that says it is for the agent or implementer picking this up, ideally inside a
collapsed `<details>` block — every file:line, trace, caveat and suggested fix. Brevity lives
in the digest, completeness below it.

## PR bodies

- The review bot (CodeRabbit) rewrites everything between its `<!-- auto-generated comment -->`
  markers, its Summary heading included. Insert your sections above the opening marker.
- Patch the live body (`gh pr view --json body`), never a saved copy. Gate the edit with
  `test -s <file>`: an empty `--body-file` blanks the PR. Run `gh` from the repo checkout.
- A scripted edit asserts each match (`count == 1`) before it replaces, then reads the live
  result back.
- A section that vanished: read `userContentEdits` (GraphQL) before blaming an agent.

## One copy

When you publish a script or procedure to a shared path, delete the local copy in the same
step. Back a "one authority" claim with an `ls`.
