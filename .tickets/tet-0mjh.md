---
id: tet-0mjh
status: open
deps: [tet-yp9b, tet-87er]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-bv0m
tags: [blueprints]
---
# Approvals: a blueprint step that waits for a person

Visor's human-input. A durable deferred the blueprint awaits, answered from Slack (buttons in the thread) or GitHub (a comment or review). Costs nothing while waiting; carries who approved.

## Acceptance Criteria

A blueprint pauses on an approval, the server restarts, a Slack button press resumes it with the approver's name.

