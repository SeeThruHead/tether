---
id: tet-l6vt
status: open
deps: [tet-r31r]
links: []
created: 2026-10-31T17:06:40Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-fvkf
tags: [console]
---
# Web console: runs, boxes, cost and traces, Terraform Cloud-style

Everyone signs in and sees their own runs; a team that is open shares its runs with everyone. Admins see everything: boxes running, VMs spun up, estimated cost, usage over time, and each run's full OpenTelemetry trace down to tool calls and ward decisions, enough to debug anything.

## Acceptance Criteria

A product person sees their runs and their open team's; an admin sees live boxes, this month's estimated cost and a usage graph, and opens one run's trace.

