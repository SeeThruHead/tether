---
id: tet-80iq
status: open
deps: [tet-yp9b]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-bv0m
tags: [runtime]
---
# Agent.decide: an agent step that must return a value matching a Schema

Like Visor's schema on ai steps. The answer is decoded with the Schema; a decode failure goes back to the agent as a message naming the fields that are wrong, up to a retry budget, then fails the step with a typed error.

## Acceptance Criteria

Triage example's Agent.decide returns a typed Triage; a test with a scripted agent that answers wrong once shows the correction message and the second answer accepted.

