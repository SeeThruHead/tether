---
id: tet-ah8l
status: open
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

