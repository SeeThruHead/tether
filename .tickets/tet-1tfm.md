---
id: tet-1tfm
status: closed
deps: [tet-8giw]
links: []
created: 2026-11-15T06:34:43Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-qdgp
tags: [claude]
---
# Claude Code box spec, Anthropic integration and model policy

ClaudeCode.box spec tweak (pinned npm package, CLAUDE_CONFIG_DIR, DISABLE_AUTOUPDATER, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, placeholder credential). anthropic integration in the store (OAuth token or API key). Model rule for api.anthropic.com: POST /v1/messages and count_tokens, reads; everything else refused with an instruction.

## Acceptance Criteria

Policy tests for allowed and refused calls; integration resolves both credential kinds.

