---
id: tet-stld
status: open
deps: []
links: []
created: 2026-11-07T04:28:13Z
type: feature
priority: 2
assignee: Shane Keulen
tags: [tether-app, agent, workflows]
---
# Agent tools for everything a person can do with runs: start a child run, schedule a wake-up, signal, take, give, stop

Every run action a person has (in the CLI, console, chat or MCP) is also a tool an agent can be given, from the same Endpoint definition, so there is never a person-only path. The two that need new engine work:

- Start a child workflow (a Change per repo, one per approach to try), each with its own box and policy, and get their results back. The child's request id derives from the parent's so a replay joins the same children.
- Sleep the run on a durable clock and wake with a note ('check CI in an hour').

A workflow decides which tools its agent gets, with limits per run (how many children, how long a sleep). Everything an agent does through them is journaled as that agent, on behalf of the run.

## Acceptance Criteria

An agent asked to try three approaches starts three child runs, waits, and reports on all three; a restart in the middle neither loses nor duplicates a child. An agent that schedules a wake-up in an hour sleeps durably and resumes with its note. Each run action in the CLI has a matching agent tool, checked by a test over the Endpoint definitions.
