---
id: tet-ffks
status: closed
deps: []
links: []
created: 2026-12-11T18:25:07Z
type: bug
priority: 3
assignee: Shane Keulen
tags: [tear, cancel, server]
---
# Cancelling a run right after tether answered with its id says there is no such run

Found by tear (tether/apps/server/tools/cancel-just-started.tear.ts, explorer tools/cancel.tear.ts).

What goes wrong for a user: tether answers a request with the run id, but the run's row is written by the workflow once it starts. A cancel sent in that gap is refused with 'cancel failed: there is no run <id>', though the run exists and then runs to completion. The user has to retry.

Interleaving: a Slack mention returns the run id; cancelRun immediately calls repo.find, which finds no row yet, and refuses. The workflow then calls recorded() -> start() and the run goes on.

Replay: bun x tear test tools/cancel-just-started.tear.ts --test tether-cancel-just-started --replay tpbt1_VFBCVAEDAxkeFdZKI4UCAAABAAAAAAAAAQAAAAALcHzZ (from tether/apps/server; replays with --twice). Timing-dependent: in one run of the test it failed one trial of two.

