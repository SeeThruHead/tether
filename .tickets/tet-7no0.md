---
id: tet-7no0
status: open
deps: []
links: []
created: 2026-11-01T02:30:48Z
type: bug
priority: 2
assignee: Shane Keulen
tags: [local-stack, boxes]
---
# Remove orphaned run boxes when the server starts

A run that dies with the server (kill -9) and is never resumed leaves its box (tether-<12 hex>) running. Failed runs now close their box (closeOnFailure), and resumed runs close theirs at the end, but nothing sweeps boxes whose execution is finished or unknown. On start, list boxes labelled tether.box=1 that are not pool slots and not owned by a running execution, and remove them.

## Acceptance Criteria

After killing the server mid-run and restarting it, docker ps shows only pool boxes and boxes of runs still in progress.

