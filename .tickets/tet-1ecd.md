---
id: tet-1ecd
status: closed
deps: []
links: []
created: 2026-11-08T02:28:11Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-cyu3
tags: [server, aws]
---
# Server settings from a Secrets Manager secret

TETHER_SECRETS names a secret holding a JSON object of settings; the server reads it as a config source under the environment (src/Secrets.ts).

