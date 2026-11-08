---
id: tet-98vn
status: closed
deps: [tet-8l38]
links: []
created: 2026-11-07T01:37:31Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [idea, chat]
---
# One progress message per agent turn, edited in place

From Touka. During a long agent step, post one status message in the thread and edit it about once a minute from the run's events: round number, names of running tools, waiting for tokens, compacting. Never tool output, arguments or provider errors. Needs the message id the chat client returns.

## Acceptance Criteria

A Review or Change turn longer than a minute shows one message in the thread that updates, and the final answer is a separate message the progress edits never overwrite.


## Notes

**2026-11-07T02:15:37Z**

Done on sk/touka-ideas (a093c58, not pushed). Pi.ts reads LiveDoc through the harness; that path only runs against a real model, since Pi.ts is outside the test coverage like the rest of the adapter.
