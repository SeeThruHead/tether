---
id: tet-jkmb
status: open
deps: [tet-4dln]
links: []
created: 2026-11-07T04:28:13Z
type: feature
priority: 1
assignee: Shane Keulen
tags: [tether-app, runs, handoff]
---
# Takeover: small building blocks a workflow composes so a person can pull a run's work down, continue with their own agent, then give it back or keep it

Support, not policy: tether provides the pieces and a workflow chooses whether and how to use them. Nothing here is baked into every run.

- A takeover signal, declared by the workflow like any other (see the declared-signals ticket). Mid agent step it asks Pi to wrap up and stop at a clean point with a summary of where it got to.
- A deterministic step that pushes the box's work to a branch or draft PR, and one that exports the Pi conversation.
- A handoff brief: one link (or text) to paste into Claude that says which repo and PR or branch to pull down, which workflow and run this is, a summary of what happened and what is undecided, and how to give it back. Served by tether, so the agent can fetch the history behind it.
- A durable 'taken' state the workflow can wait in, ended by a give signal (who, a note, the new head) or a keep signal (who).
- 'tether run take', 'give' and 'keep' (also MCP tools and a skill), derived from the signals.
- Take, give and keep, with who and the note, are events in the journal.

What happens on give (fetch the new head into the box, hand the note to the agent, open or update the PR) is the workflow's own steps. Change is the first workflow to compose them.

## Acceptance Criteria

A Change run built from the blocks: send takeover mid-turn; the agent wraps up, the work is pushed, and the person gets a brief. Pasted into Claude, it pulls the right branch and knows what happened. Edit and commit, give it back with a note: the run resumes on the new head, the agent sees the note, the PR has both sets of commits, and the history shows taken by and given back by with the note. Keep another: it ends as finished by that person and its box closes. A workflow that does not declare takeover refuses it.
