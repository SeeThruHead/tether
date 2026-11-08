---
id: tet-au8t
status: open
deps: []
links: []
created: 2026-11-08T02:28:24Z
type: feature
priority: 3
assignee: Shane Keulen
parent: tet-cyu3
tags: [aws, cost]
---
# Graviton boxes and control plane

t4g costs less than t3 (t4g.small $0.0168/h against t3.small $0.0208/h; CPU credits $0.04 against $0.05). The Pi daemon copied into a box follows the control plane's architecture today, so boxes and control plane move together, or the daemon follows the box.

