---
id: tet-wgmd
status: open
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

