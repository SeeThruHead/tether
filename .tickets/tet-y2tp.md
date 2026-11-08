---
id: tet-y2tp
status: closed
deps: []
links: []
created: 2026-11-07T01:37:31Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [idea, provisioner, ward]
---
# Ward: GitHub App tokens minted per request, scoped to the repo and the level the call needs

From Touka's egress policy. Today the ward injects one token for the whole host (GITHUB_TOKEN, Shane's gh login). Instead mint an installation token per repo and level at injection: read (contents, issues, PRs), write, ci (checks, statuses, Actions logs) and workflow (files under .github/workflows/, its own grant). A repo the run holds no grant for is reachable as the public internet would be: anonymous reads, no writes. Note git checks push permission with GET /info/refs?service=git-receive-pack before the POST, so that GET needs the write level; Git.ts only recognises the POST today.

## Acceptance Criteria

A box whose run is granted read on o/r can clone o/r with a token, cannot push to it, reads an ungranted public repo anonymously, and cannot touch .github/workflows/ without the workflow grant.


## Notes

**2026-11-07T02:31:18Z**

Done on sk/touka-ideas (ca5586a, not pushed). Grants are server-wide (TETHER_GITHUB_GRANTS) for now, not per run; minting is unit-tested against a fake GitHub with a generated key, not against a real GitHub App. Two Ward.test cases and one box test fail on this machine before and after this change (they need network through a proxy and the Docker socket).
