---
id: tet-r31r
status: open
deps: []
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-bv0m
tags: [observability]
---
# Traces: one OpenTelemetry trace per run, with agent turns and ward decisions as spans

Visor traces every step. Effect's tracer around activities, agent turns, tool calls and every ward decision (allow, deny, message), exported to the homelab's Tempo/Grafana.

## Acceptance Criteria

One run of the fix-issue example shows as a single trace in Grafana with its denied push visible as a span.

