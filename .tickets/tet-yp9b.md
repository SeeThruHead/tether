---
id: tet-yp9b
status: open
deps: []
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-bv0m
tags: [runtime]
---
# Agent steps: start, ask, send on a Pi Durable session running in a sandbox

The blueprint-facing Agent API every example uses. Agent.start returns a durable session whose tools run in the provided Sandbox through Pi's RemoteExecutionEnv. ask waits for the answer; send queues a message for a running session. Sessions survive a server restart.

## Acceptance Criteria

A blueprint starts an agent in a Docker sandbox, the server is killed mid-turn, and after restart the session continues and the blueprint gets the answer.

