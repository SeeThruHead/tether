---
id: tet-ah8l
status: closed
deps: []
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Try Claude Code by hand in a box behind the ward

Docker box with Claude Code installed, placeholder CLAUDE_CODE_OAUTH_TOKEN, ward injecting the real token for api.anthropic.com. Record every host it calls, the headers it sends, the session file path under CLAUDE_CONFIG_DIR.

## Acceptance Criteria

One headless prompt answers through the ward with the box holding only the placeholder; docs/claude-code.md corrected where it was wrong.


## Notes

**2026-11-16T08:06:23Z**

Ran in a Docker box behind the real ward on STHDEV (ward on 7701). Claude Code 2.1.325 runs as box with the placeholder token; the ward forwards GET /api/claude_code/settings, policy_limits and POST /v1/messages?beta=true (the ward matches the pathname, so the query does not matter). With a fake OAuth token Anthropic answers 401 and claude -p ends with a result event, is_error true, subtype success, terminal_reason api_error, which answerOf reads as ClaudeFailed; recorded as fixtures/auth.jsonl.
