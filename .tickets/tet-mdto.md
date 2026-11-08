---
id: tet-mdto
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
# libvirt backend for STHDEV: KVM VMs with qcow2 overlays for fast snapshots and forks

Target: new box in about 15s, snapshot in about 1s, fork into two in under 20s. STHDEV (9950X3D, 96 GB) is a good host for it.

## Acceptance Criteria

Fork a running box on STHDEV in under 30s.

