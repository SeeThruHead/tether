---
id: tet-fwkp
status: open
deps: []
links: []
created: 2026-11-10T07:00:27Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-uww3
---
# Integrations set up in the console: Connect GitHub, Discord, Gitea; credentials rotate without restarts

Shane 2026-11-10: setting tether up should not take an agent. Environment holds only the bootstrap (database URL, encryption key, how to reach a secret store). Integrations live in tether's database and are added in the console's Settings page.

## Design

Integration: kind (github-app, discord, gitea, slack), name, settings (channels, repos, features per repo). Each integration has a list of credentials; a credential is either a value encrypted with TETHER_SECRET_KEY or a reference (openbao:<path>, aws-secrets:<name>) read when needed. The newest active credential is used for new work; adding one with an expiry on the old one rotates without a restart, runs in flight keep the token they started with, an expired credential is retired, never deleted, and every use is recorded against its credential (last used, by which run). Morning summary warns a day before expiry. Connect GitHub runs GitHub's manifest flow from tether's own public URL (create app, exchange code, store pem; then install, list repos, features per repo); the existing tether-seethruhead app is imported. Discord: paste bot token, tether checks it, builds the invite URL and lists channels. Gitea and Slack: paste or reference a token. Inbound API tokens use the same shape (named, per integration, expiry, revocable, hashed).

