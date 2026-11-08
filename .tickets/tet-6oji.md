---
id: tet-6oji
status: open
deps: []
links: []
created: 2026-11-07T04:28:13Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app, mobile]
---
# The tether app on the phone: mobile first, like sth-herdr, with runs waiting on a decision at the top

Not a separate app: the tether web app, built mobile first as sth-herdr's phone PWA is (its devkit has the layout, controls and agent screen to borrow from). Signing in shows your own tether: the runs you started or that wait on you, first those waiting on a decision, then working, then done. Each shows what it did, the decision it needs and the diff or preview. Answer by tapping or dictating, take it home for later, or say you will finish it. Each answer is a signal and an event on the run, the same calls as the console and chat. What a person may see and do comes from the access ticket.

## Acceptance Criteria

On a phone, with several runs waiting, the app lists them first; answering one by voice resumes that run with the transcribed reply, and the answer shows on the run under the person's name.
