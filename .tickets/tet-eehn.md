---
id: tet-eehn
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
# Desktop boxes: a desktop, Chrome over its debugging port, screenshots and clicks, watchable live

An image layer with a desktop, installed Google Chrome with its sandbox on (house rule), Playwright over CDP, xdotool for clicks, and noVNC reached only through a tunnel with a per-session password. Feeds browser checks for agents.

## Acceptance Criteria

An agent opens a page in a box, clicks through it and returns screenshots; a person can watch the desktop live.

