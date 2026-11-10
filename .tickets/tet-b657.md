---
id: tet-b657
status: open
deps: [tet-o1kg]
links: []
created: 2026-11-10T05:54:19Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-uww3
---
# Lock the box down further

Whatever the escape tests show, plus: pids, memory and CPU limits on every box, a seccomp profile, boxes unable to reach each other, read-only paths in the Docker provisioner, the provisioner API not reachable from boxes, and the provisioner token.


## Notes

**2026-11-10T06:15:55Z**

146859e: per-box networks, --pids-limit 2048, box-supplied Authorization/Cookie dropped, CONNECT only to 443 or an exact host:port, package hosts decrypted and read-only. Left: pushes limited to the run's branch name but not its repo; disk limits on /work; read-only paths in Docker; provisioner token.
