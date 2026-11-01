---
id: tet-09zt
status: open
deps: [tet-87er]
links: []
created: 2026-10-31T17:06:40Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-p9c4
tags: [slack, latency]
---
# Fast Slack front door: a directly connected read-only model answers in seconds and hands off to a sandbox

The Slack bot will be used constantly, so it must answer within 10 seconds. A front door talks to a model directly, with no box: it reads code and docs through read-only tools and answers straight away. When the person asks for a change ('that's not how we want it, please fix it'), it starts a blueprint, says so in the thread, and hands the thread over: the sandbox run owns the conversation from then on, and the front door steps back.

## Acceptance Criteria

A question in Slack gets a first answer in under 10 seconds; a follow-up asking for a change starts a sandbox run that continues the same thread and opens a PR.

