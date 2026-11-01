---
id: tet-z5bx
status: open
deps: []
links: []
created: 2026-10-31T17:22:29Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Control plane: claims, boxes and their lifecycles as durable Effect workflows

A claim (spec, size, lifetime, owner, tags) becomes a box through a workflow: pick a runner, create or take from a pool, wait for ready, hand back an SSH target; stop, resume, fork, snapshot, expire. Survives restarts. An API (Effect RPC) for tether, CI and the CLI.

## Acceptance Criteria

A claim made just before the control plane restarts still ends with a ready box and no duplicate.

