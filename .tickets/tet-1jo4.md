---
id: tet-1jo4
status: closed
deps: []
links: []
created: 2026-11-08T02:59:15Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-22j7
tags: [tether, api]
---
# Tether boxes through the provisioner contract only

tether/apps/server's Boxes (the warm pool, claim, adopt, prepare) calls a provisioner RPC client instead of @tether/box and @tether/sandbox; the ward admits the token claim returns, with the run's policy and credentials. Lint forbids tether from importing provisioner packages other than the client.


## Notes

**2026-11-08T03:14:25Z**

Done: tether/apps/server's Boxes calls BoxesClient (claim, find, rename, upload of the agent's daemon, exec, attach, seal, unseal, release) and admits the token claim returns to its ward with the run's policy and credentials (src/Credentials.ts is tether's own). TETHER_PROVISIONER_URL points it at a separate provisioner; without it the composition root serves the same handlers in process. Lint: tether src may not import @tether/sandbox or @tether/box (tools/ may). Checked live: tether run inspect cloned, installed and tested through the ward on this path.
