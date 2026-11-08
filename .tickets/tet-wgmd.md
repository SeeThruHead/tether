---
id: tet-wgmd
status: closed
deps: []
links: []
created: 2026-10-31T17:22:29Z
type: chore
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner, lint]
---
# Hard boundary: provisioner packages that cannot import tether, enforced by lint

Move packages/devbox and the runtime half of packages/sandbox (Spec, Runtime, Docker, image by spec hash, box by name) under the provisioner; tether depends on it, never the reverse. Split into its own repo once the API settles.

## Acceptance Criteria

oxlint fails a provisioner file that imports from tether; bun run check passes after the move.


## Notes

**2026-11-08T02:58:05Z**

Done by the three-project layout on main: provisioner/ holds devbox, sandbox, box, ward and its client; tooling/lint/house-rules.ts (boundaries) fails a provisioner file that imports from tether or workflow-ui, with a test, and bun run check passes. The split into its own repo is still to come.
