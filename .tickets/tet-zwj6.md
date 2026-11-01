---
id: tet-zwj6
status: open
deps: []
links: []
created: 2026-10-31T17:34:14Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner, kubernetes]
---
# Kubernetes backend: the provisioner runs boxes as pods on a cluster

A Runtime backend that creates boxes as pods (gVisor or Kata where the nodes allow it), with warm pools; consider building on the Kubernetes agent-sandbox CRDs (SandboxTemplate, SandboxWarmPool, SandboxClaim) instead of raw pods. The runner for a cluster runs inside it. Target: the homelab's tether cluster (homelab epic: Kubernetes in the homelab).

## Acceptance Criteria

A claim on the homelab cluster gets a ready pod box from a warm pool in under five seconds, and a node VM being stopped moves new claims to the other nodes.

