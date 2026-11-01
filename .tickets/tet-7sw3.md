---
id: tet-7sw3
status: open
deps: []
links: []
created: 2026-10-31T17:00:34Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-p9c4
tags: [triggers, ward, gitea]
---
# Gitea next to GitHub: triggers, actions and ward matchers for Gitea's API

The ward understands GitHub's GraphQL and REST today. Gitea needs matchers for its REST API (pull requests, reviews, merges) and its git pushes, and the GitHub trigger and actions need a Gitea implementation behind the same service.

## Acceptance Criteria

The fix-issue example runs against a Gitea repo on the homelab with the ward refusing a push to main and the agent's own PR creation.

