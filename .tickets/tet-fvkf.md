---
id: tet-fvkf
status: open
deps: []
links: []
created: 2026-11-06T05:15:56Z
type: epic
priority: 1
assignee: Shane Keulen
tags: [tether-app]
---
# Tether app: the administrator's view of their own workflows, at the application level

Tether is everything around the agent steps that makes them a product for the person running them. The workflow UI is the engine room (any Effect workflow, every step, attempt and payload) for debugging. The tether app is about the administrator's own named workflows (Label, Review, Triage, a batch processor): what is working, what is waiting and on whom, who started it, what it achieved, what it cost, and an audit trail. It never shows fifty steps; each run links to the workflow UI to dive deeper. People ask tether things where they already are (Slack, Discord, tickets, PR comments), not in a chat screen here. The app reads the provisioner through tether's server using the provisioner's client, never directly. Built on the same design foundation as the workflow UI (tokens and basic components), not on the workflow components.

## Acceptance Criteria

An administrator sees every workflow with its health and cost, finds a stuck run and kills or retries it, sees who started each run and who approved what, starts a run from a form, sees the boxes running, and opens any run in the workflow UI.
