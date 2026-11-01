---
id: tet-20fb
status: open
deps: [tet-yp9b]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-bv0m
tags: [runtime]
---
# Budgets on agent steps: turns, time, and spend

Visor's maxTurns and max_loops. Each Agent call takes a budget; when it runs out the agent is told once to wrap up, then the step ends with a typed BudgetExceeded the blueprint can handle.

## Acceptance Criteria

A scripted agent that never finishes stops at its turn budget with BudgetExceeded; a timeout ends a real step in a sandbox.

