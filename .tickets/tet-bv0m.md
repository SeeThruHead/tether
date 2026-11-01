---
id: tet-bv0m
status: open
deps: []
links: []
created: 2026-10-31T16:56:55Z
type: epic
priority: 1
assignee: Shane Keulen
tags: [visor, blueprints]
---
# Parity with Visor: the step-level features it has and tether lacks

Visor (probelabs/visor) ships frontends, schema-checked AI steps, bounded loops, approvals, trigger-author checks, per-step traces and workflow tests. Tether's blueprint layer needs the same, written as Effect code, with the ward underneath. Comparison: ~/tmp/investigations/visor-vs-tether/visor-vs-tether.html.

## Acceptance Criteria

The three example blueprints (GitHub issue fix, Slack thread, Jira triage) run end to end on the tether server, traced, with tests that use recorded events and a scripted agent.

