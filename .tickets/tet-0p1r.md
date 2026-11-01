---
id: tet-0p1r
status: open
deps: []
links: []
created: 2026-10-31T17:23:03Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner, alchemy]
---
# Capacity as Alchemy stacks: hosts, runners and pools declared as Effect infrastructure

Alchemy v2 is infrastructure as code in pure Effect (Apache-2.0, beta): resources are Effects, providers are Layers, plan and apply like Terraform, providers for AWS, Hetzner, Fly, Kubernetes, Docker and more, and custom providers are a Layer with reconcile/delete/diff/read. The slow layer (hosts, KVM machines, AWS node groups, the runner on each, a pool's size) is an Alchemy stack the control plane deploys as a step in a durable workflow, with an approval step when it costs money. The fast layer (a box per run, seconds, thousands a day) stays direct runtime API calls from the runner; plan/apply per box is too heavy. Custom providers needed: boat, and whichever microVM backend we pick.

## Acceptance Criteria

Raising a pool's size from 2 to 4 hosts on Hetzner or boat is a change to a typed stack, planned, approved in the console, applied by the control plane, and the new runners start serving claims.

