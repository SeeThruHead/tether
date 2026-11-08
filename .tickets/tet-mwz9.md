---
id: tet-mwz9
status: open
deps: []
links: []
created: 2026-11-08T02:28:24Z
type: task
priority: 2
assignee: Shane Keulen
parent: tet-cyu3
tags: [aws, security]
---
# Pin EC2 boxes' SSH host keys

Tether connects to boxes with StrictHostKeyChecking off, on EC2 as on Proxmox. Read each box's host key once it boots (console output or a key written at bake time) and pin it per box.

