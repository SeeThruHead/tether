---
id: tet-vxfq
status: open
deps: []
links: []
created: 2026-11-08T02:59:15Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-22j7
tags: [provisioner, agent]
---
# Agent stdio to a box on a remote provisioner

attach returns an argv that only works on the provisioner's host. Bridge pi-env's stdio over a socket on the provisioner so tether and the provisioner can live on different machines.

