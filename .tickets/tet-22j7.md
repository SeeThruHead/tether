---
id: tet-22j7
status: open
deps: []
links: []
created: 2026-10-31T17:26:06Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner, api]
---
# Provisioner public API: claims and boxes as a versioned Effect RPC contract

The only thing tether (or CI, or the dev-box CLI) knows about the provisioner. Same monorepo, separate packages: a contract package (Schemas and an RpcGroup) that tether imports, and the provisioner's internals, which lint forbids tether from importing. Tether only ever runs on our provisioner; the split is for clean layers and independent deploys, not for supporting other provisioners. Calls: claim(spec, size, lifetime, owner, tags, egress) returns a claim id; watch(claim) streams status (queued, building image, starting, ready with SSH target, stopped, expired, failed); exec, stop, resume, fork, snapshot, release; listBoxes; usage. The spec is the provisioner's type, and the provisioner owns images: it builds and caches by spec hash, as packages/sandbox does today. Egress is a field on the claim (send this box's traffic through this proxy and trust this CA), so the ward stays tether's and the provisioner only wires it in. Clients authenticate with a token scoped to a project. Private, free to change: the runner protocol, Alchemy stacks, backends, pool logic.

## Acceptance Criteria

Tether's sandbox layer is rewritten against the contract package only (no import of provisioner internals) and runs the ward demo through a provisioner on ubuntu-docker.

