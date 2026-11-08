---
id: tet-m97k
status: closed
deps: []
links: []
created: 2026-11-07T01:37:31Z
type: task
priority: 3
assignee: Shane Keulen
tags: [idea, server]
---
# Same request id with a different payload is an error, not a silent join

From Touka's delivery_conflict. Runs use the request id as the idempotency key, so a retried trigger joins the run already going. A trigger that reuses a request id with a different payload is a bug upstream and should be refused with a clear error instead of joining a run that answers a different question.

## Acceptance Criteria

Starting a run twice with the same request id and the same payload returns the same execution; with a different payload it fails naming the request id.


## Notes

**2026-11-07T02:04:56Z**

Done on sk/touka-ideas (9834549, not pushed). Watch and Nightly build their own request ids and are not checked; a config change between a trigger and its retry (say a new chat model) also counts as a different payload.
