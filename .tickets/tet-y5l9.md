---
id: tet-y5l9
status: open
deps: []
links: []
created: 2026-10-31T17:26:06Z
type: chore
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner, api]
---
# Compatibility rules and tests so the tether server and the provisioner deploy independently

One monorepo, two deployables. Updating the tether server must not require updating the provisioner, and the provisioner (the part that should change least) must be updatable without touching tether. Rules: changes to a released contract version are additive only (new optional fields, new calls, new status values clients must tolerate); unknown fields are ignored on decode; a breaking change is a new RpcGroup version served next to the old one until the previous tether release no longer uses it. Tests: the contract package ships an in-memory provisioner that tether's tests use; CI runs the current tether against the last released provisioner, and the current provisioner against the last released tether's contract tests.

## Acceptance Criteria

A provisioner change that renames a contract field fails CI against the last released tether; adding an optional field passes both ways.

