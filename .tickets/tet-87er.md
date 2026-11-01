---
id: tet-87er
status: open
deps: [tet-n8l8, tet-yp9b]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-bv0m
tags: [triggers, slack]
---
# Slack trigger: mentions start a run and thread replies reach it

Slack.event, Slack.post, Slack.react, Slack.nextReply(thread, {within}). Replies in a thread a run owns resolve that run's durable wait; nothing polls.

## Acceptance Criteria

The slack-thread example holds a three-turn conversation, survives a server restart between replies, and closes after the quiet period.

