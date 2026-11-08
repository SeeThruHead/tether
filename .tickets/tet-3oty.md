---
id: tet-3oty
status: open
deps: []
links: []
created: 2026-11-06T05:15:57Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app]
---
# Settings and connections: Slack, Discord, Intercom, Jira, Linear, Gitea, GitHub, Sentry, Datadog, model providers

Each connection has a name, non-secret fields, a write-only secret field, a test-connection button and a status. Stored in the database with secrets encrypted, replacing token files under ~/.config/tether. Prefer install flows over pasting (a generated Slack app manifest, OAuth) where the provider allows. Also provisioner hosts, people (one identity across tools) and policies.

## Acceptance Criteria

Connect Slack and Jira entirely from the app, with no file on disk, and see each one's status.

