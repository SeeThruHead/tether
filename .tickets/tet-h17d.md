---
id: tet-h17d
status: open
deps: [tet-n8l8]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 3
assignee: Shane Keulen
parent: tet-bv0m
tags: [triggers]
---
# Schedules: blueprints that run on a cron

Visor's schedule. A durable cron inside the server that starts a workflow with the fire time as its idempotency key, so a restart never runs a slot twice or skips it silently.

## Acceptance Criteria

A nightly blueprint fires once per slot across a restart that spans its time.

