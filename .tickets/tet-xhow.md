---
id: tet-xhow
status: open
deps: []
links: []
created: 2026-11-05T18:52:27Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Box tools from one definition: shell, files (read, write, atomic edit), copy, background jobs, as RPC, MCP tools, CLI and a Pi extension

The box tools, declared once through Endpoint.call so the RPC, the MCP tool and the CLI command cannot drift. Jobs run in their own process group and keep their real exit code. Copy streams between local, box and box. The CLI is the main way in, for people and agents alike: it needs no client restart when anything restarts, and --help makes it discoverable. Endpoint gives each call a CLI command too (name as the command, payload schema as flags, description as help), alongside the RPC and the MCP tool, so none of the three can drift. MCP stays for clients that want typed tools.

## Acceptance Criteria

Claude Code over MCP, Pi through the extension and the CLI each create a box, run a command, edit a file atomically and copy a folder out, with the same tool names.

