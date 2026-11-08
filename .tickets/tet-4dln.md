---
id: tet-4dln
status: open
deps: []
links: []
created: 2026-11-07T04:34:48Z
type: feature
priority: 1
assignee: Shane Keulen
tags: [tether, workflows, agent]
---
# Signals a workflow declares, heard even in the middle of an agent step

The primitive under takeover, stop and steering. A workflow declares the signals it accepts, each with a Schema payload (as Temporal workflows declare signal handlers), and the server, CLI, chat and MCP derive their calls from that declaration. A signal can arrive at any time, including while Pi Durable is working: the agent step races its turn against the workflow's signals and, depending on what the workflow says for that signal, steers the agent with a message in the same conversation (new information), asks it to wrap up and stop at a clean point (takeover), or interrupts it (stop). Each signal and what the step did with it is journaled, so a replay takes the same path. Today Thread's messages and Change's PR events are hand-rolled deferreds; they become declared signals.

## Acceptance Criteria

A workflow declaring a 'note' signal and a 'wrap up' signal: a note sent mid-turn reaches the agent in the same conversation and it carries on; a wrap up sent mid-turn ends the turn at a clean point with a summary, and the workflow's next deterministic step runs. A restart between the signal and the step replays the same outcome. Sending a signal the workflow does not declare is refused with the list it does accept.

