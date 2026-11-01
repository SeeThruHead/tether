---
id: tet-mwjq
status: open
deps: []
links: []
created: 2026-10-31T17:34:14Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner, proxmox, alchemy]
---
# Proxmox backend: the provisioner creates VMs on pve1 through an Alchemy provider

Full VMs at home the way boat gives them in the cloud: clone from a template, start, stop, snapshot, delete, using a Proxmox API token scoped to one resource pool. Capacity-level VMs (Kubernetes nodes, runner hosts) are an Alchemy custom provider; per-claim VMs go through the runner's direct API calls.

## Acceptance Criteria

The provisioner claims a VM on pve1 from a template, hands back an SSH target, and deletes it on release, using only the scoped token.

