---
id: tet-4kma
status: open
deps: []
links: []
created: 2026-10-31T17:00:34Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-p9c4
tags: [blueprints, release]
---
# Blueprint: a cut release is analysed, announced in Slack, and the support bot updated

On a release webhook, read every PR in it and post to Slack: what is going out, what traders will notice, what is risky. Find changes that make the support bot wrong (light mode removed, the bot still tells users to click it) and update its knowledge or open a task for whoever owns it.

## Acceptance Criteria

A real release produces a Slack announcement with a trader-impact and risk section, and at least one support-bot correction applied or filed.

