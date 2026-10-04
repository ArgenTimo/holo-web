#!/usr/bin/env bash
# Watches the running stand and prints one line per change in its health;
# silent while it stays healthy. For a long-running session next to
# `npm run share` (and `npm run friend`), e.g.:
#
#   bash scripts/stand-watch.sh
#
# Checked every 30 s: the systemd user units the stand may run as, the API and
# the console, both public tunnel URLs, the converter's heartbeat and that
# exactly one converter runs, failed jobs, the last emulator snapshot (age,
# and that its metadata is not empty — 2026-10-03), free disk, abandoned
# export folders, the stand's own memory.
set -u
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
FS=http://127.0.0.1:8080/v1/projects/demo-holo-web/databases/\(default\)/documents
UNITS=${STAND_WATCH_UNITS:-holo-share holo-friend holo-converter}
code() { curl -s -o /dev/null -m 8 -w '%{http_code}' "$1" 2>/dev/null || echo 000; }
prev=""
while true; do
  s=()
  for u in $UNITS; do
    s+=("$u=$(systemctl --user is-active "$u" 2>/dev/null)/r$(systemctl --user show -p NRestarts --value "$u" 2>/dev/null)")
  done
  s+=("api=$(code http://127.0.0.1:5000/api/v1/health)" "console=$(code http://127.0.0.1:5175/)")
  s+=("public=$(code "$(cat .share/url 2>/dev/null)/api/v1/health")" "friend=$(code "$(cat .friend/url 2>/dev/null)/api/v1/health")")
  s+=("converter=$(curl -s -m 5 "$FS/meta/converter" -H 'Authorization: Bearer owner' | python3 -c "
import json,sys,datetime
try:
  d=json.load(sys.stdin)['fields']
  hb=datetime.datetime.fromisoformat(d['heartbeatAt']['timestampValue'].replace('Z','+00:00'))
  age=(datetime.datetime.now(datetime.timezone.utc)-hb).total_seconds()
  print('STALE' if 'stringValue' in d.get('staleReason',{}) else ('SILENT' if age>90 else 'ok'))
except Exception: print('unknown')" 2>/dev/null)")
  s+=("failed_jobs=$(curl -s -m 5 -X POST "$FS:runQuery" -H 'Authorization: Bearer owner' -H 'Content-Type: application/json' \
    -d '{"structuredQuery":{"from":[{"collectionId":"conversionJobs"}],"where":{"fieldFilter":{"field":{"fieldPath":"status"},"op":"EQUAL","value":{"stringValue":"failed"}}}}}' \
    | python3 -c "import json,sys; print(len([r for r in json.load(sys.stdin) if 'document' in r]))" 2>/dev/null || echo '?')")
  age=$(( $(date +%s) - $(stat -c %Y .emulator-data/firebase-export-metadata.json 2>/dev/null || echo 0) ))
  (( age > 1200 )) && s+=("snapshot=OLD(${age}s)") || s+=("snapshot=ok")
  [ -s .emulator-data/firebase-export-metadata.json ] && s+=("snapshot_file=ok") || s+=("snapshot_file=EMPTY")
  free=$(df --output=avail -BG . | tail -1 | tr -dc 0-9)
  (( free < 20 )) && s+=("disk=LOW(${free}G)") || s+=("disk=ok")
  c=$(pgrep -fc "^(\S*/)?node lib/index.js$")
  [ "$c" = 1 ] && s+=("converters=ok") || s+=("converters=$c!")
  n=$(ls -d firebase-export-* 2>/dev/null | wc -l)
  (( n > 1 )) && s+=("abandoned_exports=$n") || s+=("abandoned_exports=ok")
  cg=$(systemctl --user show -p ControlGroup --value holo-share 2>/dev/null)
  mem=$(awk '$1=="anon"||$1=="shmem"{s+=$2} END{print s+0}' "/sys/fs/cgroup$cg/memory.stat" 2>/dev/null)
  (( ${mem:-0} > 6*1024*1024*1024 )) && s+=("memory=HIGH") || s+=("memory=ok")
  cur="${s[*]}"
  # Healthy: every unit active, every URL 200, every check ok; counts are
  # reported only when they change. Silent on a healthy start.
  bad=$(printf '%s\n' "${s[@]}" | grep -vE '=(active/r[0-9]+|200|ok|[0-9]+)$')
  if [ -z "$prev" ] && [ -z "$bad" ]; then prev=$cur; fi
  if [ "$cur" != "$prev" ]; then
    echo "$(date +%H:%M:%S) ${bad:+ПРОБЛЕМА: $(echo $bad) | }$cur"
    prev=$cur
  fi
  sleep 30
done
