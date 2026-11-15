---
id: tet-m8cw
status: closed
deps: [tet-ah8l]
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Claude Code driver: argv and stream-json parser

Build the fixed argv; parse stream-json into Answer (transcript, tool calls, tokens, cost, decision from --json-schema); map limit errors to OutOfTokens.

## Acceptance Criteria

Unit tests on recorded sessions: plain answer, tool use with a failure, structured decision, usage limit.

