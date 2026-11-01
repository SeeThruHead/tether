---
id: tet-jans
status: open
deps: []
links: []
created: 2026-11-01T02:30:48Z
type: task
priority: 2
assignee: Shane Keulen
tags: [local-stack, gitea, homelab]
---
# Gitea webhooks reach the tether server

Gitea's GITEA__webhook__ALLOWED_HOST_LIST is external,boat-ci, so it refuses to call a LAN address like the Mac running tether. The server polls instead (src/Watch.ts, every 15 s, keyed by repo#pr@sha so a head is labelled once). The /hooks/gitea route already exists and checks an Authorization: Bearer secret (~/.config/tether/hook-secret). Needs a homelab change (add the tether host to the allow list) once tether has a stable address; until then polling is the trigger.

## Acceptance Criteria

Opening a PR on sth/tether-playground starts labelling within 2 seconds, through the webhook.

