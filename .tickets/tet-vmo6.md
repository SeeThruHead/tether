---
id: tet-vmo6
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
# Several hosts from one CLI or MCP server: homelab, STHDEV, a work AWS account

Hosts are registered by name and every call routes to one; no scheduling across hosts. Lets the work laptop drive its own AWS account and the homelab from the same tools.

## Acceptance Criteria

One MCP server creates a box on the homelab and one on another host in the same session.

