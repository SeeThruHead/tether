---
id: tet-djfm
status: open
deps: []
links: []
created: 2026-10-31T17:29:46Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [chaos, ha]
---
# Chaos engineering: break every piece on purpose, continuously, and check nothing is lost or done twice

A chaos suite that runs on a schedule against the homelab deploy (and a staging cluster at work), with real workflows running. Faults: kill tether and provisioner pods (one, all, in a loop), fail over or stop Postgres, slow it down, partition a runner from the control plane, kill the pod holding a box's ward connection mid-push, kill a box mid tool call, kill the model gateway mid-stream, expire webhooks and redeliver them twice, skew clocks. Tools: Toxiproxy for network faults, docker kill / Pumba at home, Chaos Mesh on Kubernetes. After each round, invariants are checked from the database and the outside world: every run finished or failed with a reason, no box claimed twice or leaked, no PR, comment or Slack message posted twice, cost records match boxes and tokens used. Results show in the console and alert on a broken invariant.

## Acceptance Criteria

A nightly chaos run on the homelab kills every pod of both services and fails over Postgres at least once while ten workflows run, and its invariant report is green.

