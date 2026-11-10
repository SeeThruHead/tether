---
id: tet-bvh0
status: open
deps: []
links: []
created: 2026-11-10T06:45:33Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-uww3
---
# Settings page in the console, read-only: integrations, schedules and policies

Shane 2026-11-10: a read-only Settings page. Integrations (Gitea, Discord, Slack, models): connected or not, last used, never the secret. Schedules (nightly review, Codex review, morning summary): repos, cron, last and next run. The ward's run policy: hosts and calls allowed. Values come from the environment, which the homelab fills from compose and OpenBao and AWS from Secrets Manager (TETHER_SECRETS); editing stays in those places.

