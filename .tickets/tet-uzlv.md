---
id: tet-uzlv
status: open
deps: []
links: []
created: 2026-11-05T18:52:27Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Host keys: every Proxmox box's SSH host key is made by the provisioner, seeded through cloud-init and pinned

Proxmox boxes do not pin host keys yet. Generate an ed25519 host key per box, seed it, record the public half, and connect with strict checking against that record. Images carry the key, so revert keeps it; a fork gets a new one.

## Acceptance Criteria

Connecting to a box whose host key changed is refused.

