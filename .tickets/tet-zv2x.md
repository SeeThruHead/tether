---
id: tet-zv2x
status: open
deps: []
links: []
created: 2026-11-05T18:52:27Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Grants: an agent asks for a credential or a host, a person approves, the ward injects it

A box starts with nothing. An agent requests access (a model provider, an API host, a file) through a tool; the approval appears in the agent's own UI (MCP elicitation, Pi dialog) or the CLI. Approved HTTP grants are ward injections, so the value never enters the box. Ties into the approvals ticket.

## Acceptance Criteria

A box with no grant cannot reach a model; after an approved grant it can, and revoking it stops it.

