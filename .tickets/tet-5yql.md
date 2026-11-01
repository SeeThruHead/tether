---
id: tet-5yql
status: open
deps: []
links: []
created: 2026-10-31T17:34:14Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [deploy, homelab]
---
# Two deploy targets for tether itself: Docker Compose on ubuntu-docker and Kubernetes

Compose: Postgres primary and replica, tether, provisioner, on ubuntu-docker (and unraid for the replica), provisioning into the Kubernetes cluster and Proxmox. Kubernetes: three pods each of tether and the provisioner with CloudNativePG or Patroni. Same images; the chaos suite runs against both.

## Acceptance Criteria

Both deploys run the PR-labelling workflow end to end and pass the same nightly chaos run.

