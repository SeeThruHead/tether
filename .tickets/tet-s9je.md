---
id: tet-s9je
status: closed
deps: [tet-m8cw]
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Spans per Claude Code turn and tool call

claude.turn spans per assistant message and claude.tool spans from tool_use to tool_result, opened as events arrive; step span totals as for Pi.

## Acceptance Criteria

Test with an in-memory tracer over a recorded session.

