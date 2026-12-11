---
id: tet-i27l
status: closed
deps: []
links: []
created: 2026-12-11T18:25:07Z
type: bug
priority: 1
assignee: Shane Keulen
tags: [tear, cancel, server]
---
# A cancel accepted while a run is working, not waiting, does not stop it: the run finishes as done

Found by tear (tether/apps/server/tools/cancel-while-busy.tear.ts, explorer tools/cancel.tear.ts).

What goes wrong for a user: tether run cancel answers that the run is cancelled and records a 'cancelling' event, but if the run was busy (its workflow was running a step, not suspended on a sleep or a signal) and does not suspend again, the run carries on, does its work (posts the reply, labels the PR) and ends 'done'. The console shows done. This is the case the cancel call was written for: a Label run that just woke from waiting on ChatGPT's limit is busy, so cancelling it then still labels the merged PR. In production the busy stretch is an agent turn, which can last minutes; in the fake world it is a few hundred milliseconds after the last wake.

Interleaving: a Slack mention starts a Thread run. It waits, wakes, answers, waits, wakes again (event 'woke'). While the final step runs, cancelRun reads the run as running, writes 'cancelling' and calls workflow.interrupt. The run finishes the step and ends 'done' with events '..., woke, cancelling, finished'; no 'cancelled'.

Cause: Cancel.ts uses the engine's interrupt, which in effect/workflow's WorkflowEngine takes effect only when the run would next suspend ('Safe interrupts take effect only when the run would suspend'). interruptUnsafe interrupts the running fiber.

Replay: bun x tear test tools/cancel-while-busy.tear.ts --test tether-cancel-while-busy --replay tpbt1_VFBCVAEBsxiADk5zZUMDAAABAAAAAAAAAQAAAAAAAAEAAAAAnlzwpw (from tether/apps/server; replays with --twice). Needs the local Postgres on 5433. The test waits for the second 'woke' event by polling every 5 ms, so it depends on wall-clock timing; it failed on every run I made.

