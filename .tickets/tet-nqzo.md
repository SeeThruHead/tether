---
id: tet-nqzo
status: open
deps: []
links: []
created: 2026-11-10T05:54:19Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-uww3
---
# Codex review of every push to tether, in the background

From the Engineering Codex plan: high-level RFCs in sth/engineering-codex, a background review per push reported as a commit check and PR comments from tether-bot, routed back to agents through Review Desk. Comment-only, tether's repo first.


## Notes

**2026-11-10T06:32:11Z**

971cafe: CodexReview workflow, started by the watcher per head of main in TETHER_CODEX_REPOS. One agent (gpt-6-astra) for now, sealed box, codex commit status plus one labelled issue from tether-bot when anything is found. Codex draft is sth/engineering-codex PR 1 (10 RFCs, 64 rules); reviews read the draft branch until it merges. tether-bot given read on engineering-codex and write on tether. Next: per-RFC fan-out with Kimi through OpenCode Go and a coordinator, re-reviews that resolve fixed findings, and PR comments when a branch has a PR.
