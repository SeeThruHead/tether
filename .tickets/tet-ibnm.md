---
id: tet-ibnm
status: open
deps: []
links: []
created: 2026-11-05T18:52:27Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Isolation: a box reaches only the ward, never the host, other boxes, the LAN or private ranges

Today boxes on the box network can reach each other. Docker: per-box network or nftables on the box bridge. Proxmox: the per-VM firewall already limits egress to the ward; add the drop for other guests and private ranges. On libvirt, an nwfilter on every guest interface; on Cloud Hypervisor, nftables per TAP.

## Acceptance Criteria

From inside a box, connecting to another box, the host and a LAN address all fail; the ward still works.

