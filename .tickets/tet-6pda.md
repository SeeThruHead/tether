---
id: tet-6pda
status: closed
deps: [tet-04h1]
links: []
created: 2026-11-10T07:00:55Z
type: task
priority: 0
assignee: Shane Keulen
parent: tet-fwkp
---
# Credentials from integrations: ward injections and forge tokens resolve through the store; GitHub App installation tokens minted and cached

Credentials.resolve reads Integrations; github-app credentials mint installation tokens (JWT, 50 minute cache); forge clients take their token per request; env tokens imported as credentials on first boot so nothing breaks.

