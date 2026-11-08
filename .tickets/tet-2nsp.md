---
id: tet-2nsp
status: open
deps: []
links: []
created: 2026-11-07T04:28:13Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [tether-app, boxes]
---
# Attach a terminal to a run's box, read-only by default, to watch or debug a stuck run

From the CLI and the console. The box is as constrained as ever (no credentials, only the ward, no sudo), so this is for looking, not for doing real work; real work goes through take and give. Every attach and every command typed is an event on the run.

## Acceptance Criteria

tether run attach <run> opens a shell in the run's box; it is recorded on the run; without --write the shell cannot change /work.

