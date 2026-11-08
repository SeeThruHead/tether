---
id: tet-5tko
status: closed
deps: []
links: []
created: 2026-11-08T02:28:11Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-cyu3
tags: [agent, aws]
---
# Pi's conversations mirrored to S3

Mirror in tether/packages/agent: restores a conversation directory from S3 on a machine that has never seen it, saves it after every agent step (also a failed one) and removes objects for files Pi deleted. TETHER_STATE_BUCKET turns it on; Mirror.none keeps it local.

