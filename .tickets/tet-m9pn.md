---
id: tet-m9pn
status: open
deps: []
links: []
created: 2026-10-31T17:27:06Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-p9c4
tags: [ward, ha]
---
# The ward with no single home: any tether pod can serve any box

Today the ward holds each box's token, policy and TLS endpoint in memory in one process. For several pods: box tokens, policy references and run context live in Postgres, the CA is shared, every pod listens on the same CONNECT port behind a load balancer, and decisions stream from whichever pod handled the call.

## Acceptance Criteria

A box's push is refused correctly when its CONNECT lands on a pod other than the one that admitted it, and still works after that pod is killed.

