---
id: tet-n2h2
status: closed
deps: [tet-do00]
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Escape tests for the Claude Code box

escape-e2e: placeholder only in the box, model call works through the ward, own credentials refused on writes, files and batches refused, model-only level refuses everything else.

## Acceptance Criteria

escape-e2e passes locally with Docker.


## Notes

**2026-11-16T08:06:23Z**

escape-e2e now runs Claude Code under with-model, model-only and back to run; 36 attempts refused, capabilities work. Own-header stripping on writes stays covered by the ward's unit tests (a canary token cannot distinguish it end to end).
