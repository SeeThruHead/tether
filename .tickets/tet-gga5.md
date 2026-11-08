---
id: tet-gga5
status: closed
deps: []
links: []
created: 2026-11-07T01:37:31Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [idea, chat]
---
# Stop a run from its chat thread

From Touka's !stop. A listener recognises stop in a thread whose run is live and interrupts that workflow; the reply says completed changes were not undone. Capture which run was live when stop was asked, so a stop never cancels a run started after it.

## Acceptance Criteria

Saying stop in a thread with a running Thread or Reply ends that run and posts a confirmation; stop in a thread with no live run says there was nothing to stop.


## Notes

**2026-11-07T02:08:50Z**

Done on sk/touka-ideas (f91a8b7, not pushed). Works where thread messages arrive through the hooks (Slack events, the Discord gateway forward); Socket Mode replies are one-shot Reply runs and have nothing to stop.
