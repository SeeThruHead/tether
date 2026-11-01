---
id: tet-1jxo
status: open
deps: []
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-bv0m
tags: [testing]
---
# Testing blueprints: recorded events in, a scripted agent, assertions on what happened

Visor's in-YAML tests with fixtures and mocked AI, as Effect test Layers: an in-memory engine, a scripted Agent, a recording GitHub/Slack/Jira, and a way to save a real run's events and replay them as a test.

## Acceptance Criteria

Each example blueprint has a test that runs in under a second without network, and one test replays a recorded production run.

