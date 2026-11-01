---
id: tet-u56q
status: open
deps: []
links: []
created: 2026-11-01T02:30:47Z
type: chore
priority: 1
assignee: Shane Keulen
tags: [local-stack, tests]
---
# Tests for the local stack so coverage is back to 100%

The first local stack (apps/server, packages/agent, packages/api, tether run in the CLI, Sandbox upload/attach/rename/remove, the ward keeping the request content type) went in without tests, so bun run check fails on the 100% coverage thresholds. Workflows want tests against WorkflowEngine.layerMemory with recording layers for Boxes, Agent, Gitea and Chat; the ward wants a test that a forwarded body keeps its content type (Gitea answers 400 to git-upload-pack without it); Pi.ts is an adapter over a promise library and can be excluded from coverage with a reason in the vitest config.

## Acceptance Criteria

bun run check passes with the 100% thresholds unchanged.

