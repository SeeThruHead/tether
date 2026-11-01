---
id: tet-1ilk
status: open
deps: [tet-80iq]
links: []
created: 2026-10-31T17:06:40Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-p9c4
tags: [blueprints, policy]
---
# Merge policy as config: which changes merge themselves and which wait for an engineer

Each company and repo decides. For example: docs, markdown, internal tooling or dev tools merge on their own once three different models review the change and agree it is harmless; anything touching the trading path or adding tables waits for an engineer's approval; some repos always need a human to press merge.

## Acceptance Criteria

On a test repo, a markdown-only PR merges itself after three model reviews agree, and a PR adding a table waits for an engineer.

