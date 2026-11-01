---
id: tet-n8l8
status: open
deps: []
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-bv0m
tags: [server]
---
# Tether server: one container that hosts the workflow engine and the ward and takes events in

Users write Effect workflows and run the tether server; they never set up a workflow engine. It holds the engine and its storage, the ward, and one HTTP ingress where triggers register routes. Blueprints are loaded from a repo and versioned by git hash.

## Acceptance Criteria

docker run of the image on ubuntu-docker serves a registered blueprint; a curl to its ingress starts a run that survives a container restart.

