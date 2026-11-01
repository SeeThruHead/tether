---
id: tet-qxh8
status: open
deps: [tet-r31r]
links: []
created: 2026-10-31T17:06:40Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-p9c4
tags: [evals, observability]
---
# Evals: feed runs into scoring that says how well each blueprint works

Every run's inputs, steps, outcome and human verdicts (PR merged, changes asked, answer marked wrong) are exported for evals and judge models, so a blueprint, model or prompt change can be compared against the last one.

## Acceptance Criteria

Changing the labelling blueprint's model shows a before/after score over the last week's PRs.

