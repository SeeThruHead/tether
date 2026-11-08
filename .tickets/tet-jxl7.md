---
id: tet-jxl7
status: closed
deps: []
links: []
created: 2026-11-07T01:37:31Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [idea, chat]
---
# Answer follow-ups in a thread without a mention, when a cheap model judges they are meant for tether

From Touka's followUp setting (a small model, threshold 0.6). In a thread tether is already part of, a message without a mention goes to a classifier that sees a short excerpt of the thread and says whether it is addressed to the agent; only then does it reach the run's inbox.

## Acceptance Criteria

In a thread tether answered, a follow-up question without a mention gets answered and a side remark between two people does not.


## Notes

**2026-11-07T02:24:27Z**

Done on sk/touka-ideas (af13fc4, not pushed). Also fixed a lost-message race in Thread's wait that the new test exposed. Socket Mode listeners still only handle mentions and DMs, so this applies to threads that arrive through the hooks.
