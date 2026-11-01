---
id: tet-cne1
status: open
deps: [tet-n8l8, tet-7sw3, tet-yp9b, tet-6ogk]
links: []
created: 2026-10-31T17:00:34Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-p9c4
tags: [blueprints, github, gitea, first-target]
---
# Blueprint: every new PR gets labels, a risk read and owners from a webhook, not a CI job

Replaces LLM jobs in CI. On pull_request opened and synchronize, a quick read-only agent labels the PR, rates risk, notes what it touches (trader-facing, schema changes, auth), and requests the right reviewers.

## Acceptance Criteria

PRs opened on a real repo get labels and a risk comment within a minute, with no CI minutes used.


## Notes

**2026-10-31T17:06:40Z**

First end-to-end target (Shane, 2026-10-31): run this on Gitea first, on the homelab. Smallest set of pieces: the server, a Gitea webhook, an agent step on a small model, the ward with Gitea matchers, and a comment back on the PR.
