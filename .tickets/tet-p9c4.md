---
id: tet-p9c4
status: open
deps: []
links: []
created: 2026-10-31T17:00:33Z
type: epic
priority: 1
assignee: Shane Keulen
tags: [sdlc, teams]
---
# Tether for a team's whole development lifecycle: the blueprints and infrastructure a 100-engineer org needs

Tested in the homelab, designed for work. Engineers start many tasks at once, directly or by filing issues that get worked on automatically. Product people ask Slack how the product works without pulling in an engineer. Non-developers ask Slack for a feature in a codebase built for agents; an engineer gets a summary (front end only, two new tables, security notes) and approves. Bots listen to webhooks instead of burning CI minutes on LLM jobs. Releases are analysed and announced, and the support bot is kept current. Flat cost: a fixed pool of always-on boxes plus spot capacity, not per-execution billing.

## Acceptance Criteria

Each use case below runs as a blueprint at work on GitHub and at home on Gitea, from Slack or webhooks, within the box pool's fixed cost.

