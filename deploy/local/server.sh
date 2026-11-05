#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
secret() { if [ -s "$1" ]; then tr -d '[:space:]' < "$1"; fi; }
export GITHUB_TOKEN="${GITHUB_TOKEN:-$(gh auth token)}"
export TETHER_GITEA_TOKEN="$(secret ~/.config/gitea/tether-bot-token)"
export TETHER_HOOK_SECRET="$(secret ~/.config/tether/hook-secret)"
for pair in SLACK_BOT_TOKEN:slack-bot-token SLACK_APP_TOKEN:slack-app-token DISCORD_TOKEN:discord-token; do
  value="$(secret ~/.config/tether/${pair#*:})"
  if [ -n "$value" ]; then export "TETHER_${pair%%:*}=$value"; fi
done
bun run --cwd tether/apps/console build >/dev/null
export TETHER_CHECK_IN_SECONDS="${TETHER_CHECK_IN_SECONDS:-60}"
exec bun run --cwd tether/apps/server server
