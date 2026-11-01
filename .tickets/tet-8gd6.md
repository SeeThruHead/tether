---
id: tet-8gd6
status: open
deps: []
links: []
created: 2026-10-31T17:00:34Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-p9c4
tags: [blueprints, github]
---
# Blueprint: issues labelled for tether are worked on automatically, many at once

Filing an issue (or labelling or assigning it to tether) starts the fix-issue blueprint. An engineer can start fifteen at once; they queue against the box pool with a fair share per person and team.

## Acceptance Criteria

Fifteen labelled issues produce fifteen runs that queue and complete within the pool, each with its own PR.

