---
id: tet-8giw
status: closed
deps: [tet-ah8l]
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Ward: injections name their header; x-api-key is a box credential

Egress.inject takes the header to set (authorization default, x-api-key for API keys). x-api-key joins authorization and cookie in Exchange's boxCredentials, never forwarded on a write.

## Acceptance Criteria

Ward tests cover both headers and the stripping of a box's own x-api-key on writes.

