---
name: visual-walkthrough
description: Async walkthrough of a UI change that the user opens on his own time — live tailnet links plus a tracker document of screenshots in walk order. Use when UI work is ready for the user to look at, such as a walked UI PR, a finished feature, or a stage switched to a branch.
---

# Visual walkthrough

A walkthrough is **async**: the user opens it whenever he likes, with no agent waiting.

Where screenshots go: see `ui-pr-screenshots`. The PR still gets its attached shots; this document is a toolkit extra.

Produce both parts below and post them together in chat, in the `teammate-writing` voice. PR links use the review form the pack's `comms` skill names.

## 1. Live links

Serve the stage by following `tailscale-serve`. Post:

- The branch and the short commit SHA that the stage serves.
- One exact tailnet deep link per changed screen, in walk order. Curl each one first.
- Sign in on the tailnet host, not localhost. The pack's stage skill (the one its `stage:` row points at) says how.
- The seed login for each link (persona and email from the repo README).
- One line: the runner keeps the stage on this branch until the user is done or another walk needs the stage.

## 2. Tracker document

Create a document on the task (Linear: `save_document` with the issue; GitHub: a comment on the issue), with images uploaded per `visual-screenshots` § Tracker comment. One section per changed screen, in walk order:

- A one-line "what to look for".
- The before and after screenshots, each with a caption.
- The tailnet deep link from part 1 and its seed login.
- A "Notes:" line.

Use lists, not tables. Update the same document on later rounds. Post its link in chat, and as an `Also:` line under `## Screenshots` in the PR.

## Testbooks

A testbook is a walkthrough for many scenarios: numbered steps, persona chips, navigation by visible row names (never raw routes), and a per-step critique prompt. Verify the names against the stage DB.

Done when the chat message holds the branch and commit, every deep link with its login, and the tracker document link, and every deep link returned 2xx/3xx.
