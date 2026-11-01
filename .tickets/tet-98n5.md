---
id: tet-98n5
status: open
deps: []
links: []
created: 2026-10-31T17:22:29Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Runners: a small agent in each environment that pulls work from the control plane

Nuon's model: the runner lives where the machines are (homelab host, an AWS account, a boat account), dials out to the control plane, and runs create/stop/snapshot locally. No inbound access to any environment. Reports capacity and health.

## Acceptance Criteria

A runner on ubuntu-docker behind NAT and one for boat both serve claims from the same control plane.

