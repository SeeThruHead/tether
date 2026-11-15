---
id: tet-z4e6
status: closed
deps: [tet-04y0, tet-m8cw]
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Claude Code sessions durable across stop, resume and retry

Session id from the conversation key; restore into the box before, copy out after (also on failure) with download; Mirror to S3; --session-id first, --resume after; finished request records so a retry does not run a turn twice.

## Acceptance Criteria

Tests for first run, resume, retry after a lost response, and a box that lost its session file.

