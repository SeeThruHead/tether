#!/usr/bin/env bash
# usage: crash-drill.sh [scenario] [json body]   e.g. crash-drill.sh jira-issue '{}'
set -uo pipefail
cd "$(dirname "$0")/../.."
SCENARIO="${1:-jira-issue}"
BODY="${2:-{\}}"
LOGS=~/tmp/investigations/tether-run/logs
psql() { docker exec -i tether-local-postgres-1 psql -U tether -d tether -tA "$@"; }
log() {
  echo "$(date +%T) $1"
  curl -s -o /dev/null -X POST localhost:4318/v1/logs -H 'content-type: application/json' -d "$(jq -n --arg m "$1" --arg run "${RUN:-}" --arg t "$(date +%s)000000000" '{resourceLogs:[{resource:{attributes:[{key:"service.name",value:{stringValue:"tether-crash-drill"}}]},scopeLogs:[{logRecords:[{timeUnixNano:$t,severityText:"WARN",body:{stringValue:$m},attributes:[{key:"run",value:{stringValue:$run}}]}]}]}]}')"
}

FIRED=$(curl -s -X POST "localhost:7800/scenarios/$SCENARIO" -H 'content-type: application/json' -d "$BODY")
RUN=$(echo "$FIRED" | grep -oE '[0-9a-f]{32}' | head -1)
[ -n "$RUN" ] || { echo "no run id in: $FIRED"; exit 1; }
log "crash drill: started $SCENARIO, run $RUN"

until [ "$(psql -c "select count(*) from tether_events where run_id='$RUN' and kind='agent'")" -ge 1 ]; do sleep 0.5; done
sleep 4
STEP=$(psql -c "select detail from tether_events where run_id='$RUN' and kind='agent' order by at desc limit 1")
PID=$(pgrep -f 'bun tools/server.ts' | head -1)
kill -9 "$PID"
psql -c "insert into tether_events (run_id, kind, detail) values ('$RUN', 'crash drill', 'killed the tether server (pid $PID) with kill -9 while: $STEP')" >/dev/null
log "crash drill: killed the tether server (pid $PID) with kill -9 in the middle of run $RUN while: $STEP"

sleep 3
(nohup deploy/local/server.sh > "$LOGS/server.log" 2>&1 &)
until curl -s -m 1 localhost:7700/health >/dev/null; do sleep 0.5; done
log "crash drill: server is back up; waiting for run $RUN to finish on its own"

for _ in $(seq 1 120); do
  STATUS=$(psql -c "select status from tether_runs where id='$RUN'")
  [ "$STATUS" = "running" ] || break
  sleep 3
done
log "crash drill: run $RUN ended with status $STATUS"
psql -c "select to_char(at,'HH24:MI:SS') || '  ' || kind || '  ' || detail from tether_events where run_id='$RUN' order by at, id"
echo "http://localhost:7700/console/runs/$RUN"
