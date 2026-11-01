---
id: tet-wfl1
status: open
deps: []
links: []
created: 2026-10-31T17:31:07Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [postgres, ha, homelab, chaos]
---
# Homelab Postgres with replication and automatic failover

So failover is exercised at home, not only on AWS. A primary and a streaming replica on different hosts (ubuntu-docker and unraid), with automatic failover that needs a third voter to avoid split brain. Options: Patroni with a three-member etcd (third member on the mini or a small VM), or pg_auto_failover with its monitor on a third host. Clients find the primary through libpq multi-host connection strings with target_session_attrs=read-write, or HAProxy reading Patroni's health endpoint. Backups with pgBackRest or WAL-G to the array. The chaos suite fails it over on purpose.

## Acceptance Criteria

Stopping the primary's host promotes the replica within 30 seconds, tether and the provisioner reconnect on their own, running workflows finish, and the old primary rejoins as a replica.

