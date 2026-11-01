#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/../.."
pkill -f 'bun tools/server.ts'
for _ in $(seq 1 40); do lsof -nP -iTCP:7700 -iTCP:7701 -sTCP:LISTEN >/dev/null || break; sleep 0.5; done
(nohup deploy/local/server.sh > ~/tmp/investigations/tether-run/logs/server.log 2>&1 &)
for _ in $(seq 1 60); do curl -s -m 1 localhost:7700/health >/dev/null && { echo "tether up"; exit 0; }; sleep 0.5; done
echo "tether did not start:"; tail -5 ~/tmp/investigations/tether-run/logs/server.log; exit 1
