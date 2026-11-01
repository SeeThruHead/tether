---
id: tet-mwoe
status: open
deps: [tet-n8l8, tet-yp9b]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-bv0m
tags: [triggers, github]
---
# GitHub trigger: a GitHub App's webhooks start and feed blueprints

GitHub.webhook(event, handler) with signature checks; events on a run's pull request (reviews, review comments, checks, merge) are routed to that run. Includes the GitHub actions blueprints need: open PR, comment, label, wait for checks, untilMerged.

## Acceptance Criteria

The fix-issue example runs from a real label on a Gitea or GitHub repo through to a merged PR, answering one review on the way.

