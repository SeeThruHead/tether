---
id: tet-ce3p
status: open
deps: []
links: []
created: 2026-10-30T19:57:29Z
type: epic
priority: 1
assignee: Shane Keulen
tags: [fleet, agents]
---
# Fleet fan-out: one prompt starts an agent thread on every machine and gathers the answers

Target demo (Theo's T3 Code, Oct 2026): from one chat, 'spin up a Claude Haiku thread on each of those machines to check disk space and RAM'. The control agent lists the machines it can reach, starts one thread per machine with the chosen model, each thread runs its tools on its own machine, and the control agent reports back one table (machine, disk free, disk used/total, RAM in use, RAM total) and calls out the tightest. Every thread also shows up as its own session in the sidebar with live status (working, done) so any one can be opened and continued.

Our machines: the mini, the work Mac, ubuntu-docker, unraid, boat devboxes (tether box), and the CI pool boxes. Must say in the prompt which machines it runs on, like the demo.

## Acceptance Criteria

- A machine registry the control agent can read: name, how to reach it (SSH target, or tether box id), what it is allowed to run.
- One tool for the control agent: start a thread on machine X with model M and prompt P; returns a thread id. Threads run their tools on that machine through Pi's RemoteExecutionEnv (same path devboxes use).
- Threads are durable sessions: listed with status, readable, and resumable by a human or the control agent.
- The control agent waits on all threads and merges their final answers into one reply.
- The exact demo prompt works across at least the mini, ubuntu-docker, unraid and one boat box, and returns the table.

