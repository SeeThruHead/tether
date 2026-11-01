#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export TETHER_HOOK_SECRET="$(tr -d '[:space:]' < ~/.config/tether/hook-secret)"
exec bun run --cwd apps/world world
