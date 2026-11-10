---
id: tet-04h1
status: closed
deps: []
links: []
created: 2026-11-10T07:00:55Z
type: task
priority: 0
assignee: Shane Keulen
parent: tet-fwkp
---
# Integrations store: integrations and their credentials in Postgres, values encrypted, references read from OpenBao or Secrets Manager

IntegrationsRepo (tether_integrations, tether_credentials, tether_credential_uses); SecretKey service (AES-GCM with TETHER_SECRET_KEY); references openbao:<path> and aws-secrets:<name>; Integrations.current(kind) picks the newest active credential, expired ones retired; uses recorded per credential.

