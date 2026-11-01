---
id: tet-44br
status: open
deps: []
links: []
created: 2026-10-31T17:27:06Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [ha, cluster]
---
# High availability: tether and the provisioner each run as three or more pods on Effect cluster, coordinated through Postgres

No Raft or quorum of our own. Effect cluster (effect/cluster in v4) shards entities across runners and takes shard ownership with Postgres advisory locks (SqlRunnerStorage), keeps messages in SqlMessageStorage, runs workflows through ClusterWorkflowEngine, checks pod health through Kubernetes (RunnerHealth, K8sHttpClient), and offers Singleton and ClusterCron for things that must run once (pool reconciler, schedules, expiry sweeps). When a pod dies its shards move to the others and in-flight workflows resume from the journal. The quorum is Postgres: one instance at home, an HA Postgres at work (CloudNativePG, RDS Multi-AZ). Runners dial in and reconnect to any provisioner pod. Same pattern for tether's server and the provisioner's control plane; each gets its own database or schema.

## Acceptance Criteria

With three pods of each, killing any one pod mid-run loses no claim, no workflow and no webhook; the run finishes on another pod and the console shows it moved.

