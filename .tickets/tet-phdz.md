---
id: tet-phdz
status: open
deps: []
links: []
created: 2026-11-05T18:52:27Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Recovery: every box operation records its intent first, and a reaper finishes or rolls back what a crashed process left

Box operations run as durable workflow steps; anything outside a workflow (a CLI call) records intent before side effects. A reaper repairs drift: boxes missing from the backend, tokens and routes for boxes that no longer exist, orphans. Covers removing orphaned run boxes.

## Acceptance Criteria

Kill the provisioner in the middle of a fork; on restart the fork either completes or leaves nothing behind.

