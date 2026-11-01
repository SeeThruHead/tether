---
id: tet-liyq
status: open
deps: []
links: []
created: 2026-10-31T17:00:34Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [infra, provisioner]
---
# Box pool: always-on warm boxes plus spot capacity at a flat cost

Claims are served from a pool instead of creating a box each time. Warm boxes are forked from a template snapshot per spec so a quick blueprint starts in seconds; overflow goes to spot capacity up to a ceiling; beyond that claims queue. Same shape as the boat-ci pool controller. Provisioner-side: tether only makes claims. Light read-only steps may not need a box at all (open question).

## Acceptance Criteria

Fifty PR-opened events in a minute are all handled with no more than the configured boxes, each waiting run visible in the queue, and the month's box cost matches the pool size.

