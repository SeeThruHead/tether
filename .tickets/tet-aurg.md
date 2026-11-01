---
id: tet-aurg
status: open
deps: []
links: []
created: 2026-10-31T17:22:29Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-p9c4
tags: [models, cost]
---
# Model gateway: one proxy for model traffic with per-person and per-team spend limits

Coder's AI Gateway idea, built ourselves. Agent steps and the front door call models through it; it authenticates the caller, records tokens and tool calls per run, person and team, and refuses or downgrades when a limit is reached. Open question: part of the ward, or a separate service.

## Acceptance Criteria

A team over its monthly limit gets a clear refusal on its next agent step, and the console shows spend per person.

