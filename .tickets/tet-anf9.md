---
id: tet-anf9
status: open
deps: []
links: []
created: 2026-10-31T17:28:14Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [storage, ha, cluster, postgres]
---
# Storage: Postgres everywhere, so every pod can die and the database carries on

Decision (Shane, 2026-10-31): Postgres only, one dialect. At home it is a Postgres container next to the two services; on AWS it is RDS Multi-AZ or Aurora (or CloudNativePG on Kubernetes) with failover. Both services hold no state: workflow journals, cluster messages and shard locks (Effect cluster's SqlMessageStorage and SqlRunnerStorage), claims, boxes, runs, costs and people all live in Postgres, one database or schema per service. Pi Durable's conversations go there too, through a Pi Durable storage backend on the same Postgres (a community one exists, @netzlabor/pi-durable-postgres 0.2.0; evaluate it or write our own). Goal: every tether and provisioner pod can go down, the database can fail over, and starting the pods again carries on every run, agent conversation included, from where it stopped. Known edge: a tool call or model call in flight at the crash is repeated on resume, so tools must be safe to repeat or report that they already ran.

## Acceptance Criteria

With every pod of both services killed mid-run and the Postgres primary failed over, restarting the pods completes every run, including an agent mid-conversation, with no box claimed twice and no PR or comment posted twice.

