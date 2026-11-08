---
id: tet-twj2
status: open
deps: []
links: []
created: 2026-11-06T05:15:57Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app]
---
# Datadog: Pup for agents, plus deterministic triggers and scheduled queries

Agents use Datadog's Pup CLI inside their box, with credentials added by the ward. Deterministic side, no agent needed: monitors and alerts start runs (webhook triggers), and workflows run Datadog queries on a schedule and act on the results. A connection in settings.

## Acceptance Criteria

A Datadog monitor alert starts a run, a scheduled query feeds a workflow, and an agent answers a question with Pup.

