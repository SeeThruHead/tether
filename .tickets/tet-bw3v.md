---
id: tet-bw3v
status: open
deps: []
links: []
created: 2026-11-08T02:28:24Z
type: chore
priority: 3
assignee: Shane Keulen
parent: tet-cyu3
tags: [aws, cost]
---
# Clean up AMIs and snapshots no spec uses

Every spec change bakes a new AMI and keeps its snapshot ($0.05/GB-month). Deregister images, and delete their snapshots, that no box or recent run has used for a while.

