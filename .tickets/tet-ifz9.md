---
id: tet-ifz9
status: open
deps: []
links: []
created: 2026-11-06T05:23:18Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app]
---
# Stuck runs: a place to review them and retry, resume, clear or kill them

Runs that stopped moving (a crashed step, a wait with no answer, out of tokens for too long) are listed with the reason in plain words. Actions go through the client as plain calls and land in the audit trail.

## Acceptance Criteria

A stuck run is shown with its reason, and killing or retrying it from the app works and is audited.

