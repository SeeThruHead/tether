---
id: tet-6t2j
status: open
deps: []
links: []
created: 2026-11-07T04:28:13Z
type: feature
priority: 2
assignee: Shane Keulen
tags: [provisioner, pve]
---
# Pause a box with its memory on Proxmox, so a run waiting days costs nothing and wakes with its processes running

In the provisioner, not tether: a pause and resume on the runtime contract. Proxmox does it with 'qm suspend --todisk' and resume; Docker can only stop and keep the disk. Tether pauses a run's box while the run waits on a review, a reply or a handoff, and resumes it on the signal. The ward's admission and the box token must survive the pause.

## Acceptance Criteria

A Change run waiting on review comments has its VM suspended to disk; a comment resumes it, and a process started before the pause is still running.

