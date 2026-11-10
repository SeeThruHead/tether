---
id: tet-o1kg
status: open
deps: []
links: []
created: 2026-11-10T05:54:19Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-uww3
---
# Escape tests: start a real box behind the ward and try everything a hostile agent would

Real Docker, real ward, real provisioner. Each test asserts a refusal: direct internet, DNS, other boxes, the host and Docker socket, the gate, cloud metadata, privilege escalation, writes outside /work and /home/box, secrets in env and files, pushes to main or another branch, GraphQL mutations, unlisted hosts, a stolen or forged ward token, fork bombs, memory and disk exhaustion, the provisioner's port 7710 from inside a box.


## Notes

**2026-11-10T06:15:55Z**

146859e: tools/escape.ts, bun run --cwd tether/apps/server escape-e2e. Real Docker, real ward, run policy, canary credentials; 4 capability checks and 28 attempts. First run found: boxes reach each other, no process limit, any port open on tunnelled hosts. All 28 refused after the lockdown in the same commit. Next: a CI job with Docker, more attempts (pushes to another repo, disk filling, seccomp syscalls), and the first-run race where the box started before its image finished building.
