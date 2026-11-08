---
id: tet-a4us
status: open
deps: []
links: []
created: 2026-11-07T04:33:06Z
type: feature
priority: 3
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app, auth]
---
# Who sees what: everyone sees everything by default, with an optional narrower, plain view for non-technical people

Open question, to settle before the app grows past one team. Default for engineering companies: every member sees and acts on every run, workflow and box, and admins also change settings and connections. Some places want a product manager or support person to see only their own requests and the workflows meant for them, in plain words (what was asked, what tether did, what it needs from them), with no steps, boxes or diffs. Options to weigh: a per-workflow audience (who may start it, who may see its runs), a per-person view (full or plain) separate from their role, and whether a run started from Slack belongs to the person who asked. Builds on the accounts ticket's admin and member roles.

## Acceptance Criteria

A written decision on the model, then: with the default, a new member sees every run; a person given the plain view sees only their runs and the workflows open to them, without steps or boxes.

