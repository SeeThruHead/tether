---
id: tet-eiki
status: open
deps: []
links: []
created: 2026-11-06T05:35:00Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-fvkf
tags: [tether-app, auth]
---
# Accounts: email and password, Pocket ID, and a dev mode where you sign in as anyone without a password

Sign-up and sign-in for the tether app. Production: email and password (hashed), and Pocket ID over OIDC; an admin list decides who administers. Roles to start: admin and member. Each person can make agent tokens for their MCP, so everything an agent does through intents is recorded as that person in Activity. Dev mode (an explicit setting that is refused outside local development): the sign-in page lists people and has 'add a person' with just a name, no password; picking one starts a session for them. Sessions are per browser, so two browsers can be two different people at once. Follow the shape of sth-life's framework auth (password plus Pocket ID) but built here, not imported. People link to their identities in Slack, Gitea and Jira (see the people-across-tools ticket).

## Acceptance Criteria

In dev mode, open the app in two browsers, add two people by name and sign in as each, with no password; each sees their own approvals and their actions land in Activity under their name. In production, sign in with Pocket ID or a password, and dev mode cannot be turned on.

