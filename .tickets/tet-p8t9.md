---
id: tet-p8t9
status: open
deps: []
links: []
created: 2026-11-06T05:15:57Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app]
---
# Intents: the MCP drives the app in front of you, clicking and filling forms, but never a secret

Every UI action is a Foldkit Message, so an intent is that Message sent by the agent: open settings, press plus, choose Discord, fill a field, save. Tether relays it over the app's WebSocket to the person's open tab (opening one if needed), and the person watches it happen. The agent reads what is on screen (non-secret values, errors, what it is waiting for). Fields marked secret in a form's schema are refused to intents: the person types them and presses save, like a Herdr pane taking input into a file. Works fully without an MCP.

## Acceptance Criteria

An agent walks a person through adding Discord: it navigates and fills every field except the token, the person types the token and saves, and the agent then tests the connection.

