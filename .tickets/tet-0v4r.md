---
id: tet-0v4r
status: open
deps: []
links: []
created: 2026-10-31T17:22:29Z
type: epic
priority: 1
assignee: Shane Keulen
tags: [provisioner]
---
# Provisioner: our own control plane for boxes on any infrastructure, separate from tether

The layer below tether, built in Effect, not Nuon, Temporal or Coder. It gives out machines (containers, microVMs, full VMs) on the homelab, boat and AWS for any use: agent runs, CI jobs, dev containers, a big box per developer at login with Forkyard making it feel local. It knows nothing about agents or blueprints. Shape borrowed from Nuon: one control plane, a pull-based runner in each environment, provisioning as durable workflows (Effect workflow). Coder bundles both layers; we keep them apart. Research: ~/tmp/investigations/provisioner-landscape/provisioner-landscape.html.

## Acceptance Criteria

Tether, a CI pool and a developer's morning box all get machines from the provisioner through the same API, on at least the homelab and boat.

