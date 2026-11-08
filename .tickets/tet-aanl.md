---
id: tet-aanl
status: open
deps: []
links: []
created: 2026-11-06T05:23:18Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app]
---
# Boxes: what is running on the provisioner, per workflow and run, read through tether with the provisioner's client

Tether's server asks the provisioner through its client and shows the boxes (and pods) running, what each is for, how long it has run and what it costs. The app never talks to the provisioner directly.

## Acceptance Criteria

The boxes page lists every box a run holds and frees it when the run ends.

