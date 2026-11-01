---
id: tet-c0lo
status: open
deps: [tet-mwoe]
links: []
created: 2026-10-31T16:56:55Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-bv0m
tags: [blueprints, security]
---
# Who triggered it: check the author before trusted steps run

Visor's hasMinPermission('MEMBER'). Each trigger event carries its author and their standing (GitHub repo permission, Slack workspace member, Jira group); a helper the blueprint calls first, refusing with a reply to the author.

## Acceptance Criteria

A labelled issue from an outside contributor gets a reply and no run; the same from a member starts one.

