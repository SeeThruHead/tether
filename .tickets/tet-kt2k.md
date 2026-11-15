---
id: tet-kt2k
status: open
deps: []
links: [tet-qdgp]
created: 2026-10-31T17:06:40Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-p9c4
tags: [runtime]
---
# Any harness as an agent step: Pi Durable, Pi without durability, Codex, Claude Code

Pi Durable comes first. A step is an interface, so the same blueprint can run a step through Pi without durability, Codex, or local Claude Code (useful on a laptop; claude -p spends usage credit, so not the default).

## Acceptance Criteria

One blueprint step runs through Pi Durable in the homelab and through Codex locally by swapping a Layer.

