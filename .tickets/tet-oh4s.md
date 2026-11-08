---
id: tet-oh4s
status: open
deps: []
links: []
created: 2026-11-07T04:28:13Z
type: feature
priority: 2
assignee: Shane Keulen
tags: [provisioner, ward, auth]
---
# Ward-signed OIDC tokens, so clouds that accept federated identity trust a run without a stored key

The ward holds a signing key and publishes its JWKS; for a host whose egress names an audience it signs a short-lived token whose subject names the run and its grants, and injects it like any credential. The box never has it. The same job as the GitHub App minting, in the standard shape (as amp orb id-token, but outside the box).

## Acceptance Criteria

A box calls a service configured to trust the ward's issuer and gets in with no secret configured for that service; the token's subject names the run and expires within the hour.

