---
id: tet-6ogk
status: open
deps: []
links: []
created: 2026-10-31T17:06:40Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-p9c4
tags: [models, cost]
---
# Models per step: choose the model in blueprint config and track what each run costs

Every agent step names its model in config (cheap models for labelling, strong ones for building). Usage and cost are recorded per step, run, person and team. Billing model is open: API keys with caps, team subscriptions, or local models for cheap jobs, possibly mixed. Caps per team and per blueprint stop or downgrade runs before they overspend.

## Acceptance Criteria

The PR-labelling blueprint runs on a small model and the fix-issue blueprint on a large one, both chosen in config, and the console shows each run's tokens and cost.

