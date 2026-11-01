---
id: tet-733f
status: open
deps: []
links: []
created: 2026-10-31T17:22:29Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Backends: Docker, boat, and one microVM runtime behind one Runtime interface

Docker and boat exist. Add one microVM backend for the homelab and bare metal (shortlist: E2B Embed, microsandbox, cocoon sandbox; needs KVM on the host). EC2 or Kubernetes agent-sandbox at work later.

## Acceptance Criteria

The same spec runs as a Docker container, a boat VM and a microVM, chosen by the claim.

