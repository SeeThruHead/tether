---
id: tet-ht0j
status: open
deps: []
links: []
created: 2026-11-08T02:28:24Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-cyu3
tags: [aws, provisioner]
---
# A stopped warm pool on AWS

At home the server keeps two warm boxes running; on AWS each is an always-on instance (about $243 a month for two t3.xlarge). Keep the pool stopped instead, paying only for disks, and resume a pooled box for a run; docs/aws.md tells AWS users to set TETHER_POOL=0 until then.

