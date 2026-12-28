#!/bin/bash
# Run by cachedeep-self-heal.timer every 30 seconds.
# Maintenance: touch /var/lib/cachedeep-self-heal/maintenance to pause all healing,
# or /var/lib/cachedeep-self-heal/maintenance-<container> for one container.
set -u
LOG=${CD_SELF_HEAL_LOG:-/var/log/cachedeep-self-heal.log}
mkdir -p "$(dirname "$LOG")"
DATA=/opt/cachedeep/new-api/data
# Kept in a root-only directory so the console user cannot redirect these writes.
STATE=${CD_SELF_HEAL_STATE:-/var/lib/cachedeep-self-heal}
install -d -o root -g root -m 700 "$STATE" || exit 1
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$LOG"; }

[ -e "$STATE/maintenance" ] && exit 0
paused() { [ -e "$STATE/maintenance-$1" ]; }

fixed=0
for side in one-api.db-wal one-api.db-shm; do
  p="$DATA/$side"
  if [ -d "$p" ]; then
    if [ -z "$(find "$p" -mindepth 1 -print -quit)" ]; then
      docker stop cachedeep-routing >/dev/null 2>&1 || true
      docker stop new-api >/dev/null 2>&1 || true
      rmdir "$p" && log "removed empty directory $p" && fixed=1
    else
      log "left non-empty directory $p"
    fi
  fi
done

probe() {
  case "$1" in
    new-api) curl -sf -m 5 http://127.0.0.1:3001/api/status >/dev/null ;;
    routing) curl -sf -m 5 http://127.0.0.1:8788/health >/dev/null ;;
    opcpay) curl -sf -m 5 http://127.0.0.1:8790/health >/dev/null ;;
    admin) curl -sf -m 5 http://127.0.0.1:8795/healthz >/dev/null ;;
    caddy)
      local code
      code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H 'Host: api.cachedeep.com' http://127.0.0.1/ 2>/dev/null)
      [ -n "$code" ] && [ "$code" != 000 ]
      ;;
  esac
}

wait_up() {
  local name=$1 tries=$2 i
  for ((i = 0; i < tries; i++)); do
    probe "$name" && return 0
    sleep 2
  done
  return 1
}

# Mail an outage at most every 6 hours per service.
alert_down() {
  local name=$1 subject=$2 text=$3
  local stamp="$STATE/$name-down-alerted"
  [ -n "$(find "$stamp" -mmin -360 2>/dev/null)" ] && return 0
  local key from to
  key=$(sed -n 's/^RESEND_API_KEY=//p' /opt/cachedeep/secrets/resend.env 2>/dev/null | tr -d '"\r' | head -1)
  [ -n "$key" ] || return 0
  from=$(sed -n 's/^RESEND_FROM=//p' /opt/cachedeep/secrets/resend.env 2>/dev/null | tr -d '"\r' | head -1)
  to=$(sed -n 's/^CD_ADMIN_ALERT_TO=//p' /opt/cachedeep/secrets/admin-console.env 2>/dev/null | tr -d '"\r' | head -1)
  if printf 'Authorization: Bearer %s\n' "$key" | curl -sf -m 10 https://api.resend.com/emails -H @- -H 'Content-Type: application/json' \
    -d "{\"from\":\"${from:-CacheDeep <noreply@cachedeep.com>}\",\"to\":[\"${to:-CacheDeep@outlook.com}\"],\"subject\":\"[CacheDeep] $subject\",\"text\":\"$text\"}" >/dev/null; then
    touch "$stamp"
    log "$name down alert sent"
  fi
}

# Restarts only after two failed runs in a row, then backs off from 2 to 30 minutes.
heal() {
  local name=$1 ctr=$2 label=$3
  paused "$ctr" && return 0
  local fails=0 restarts=0 next=0 now
  now=$(date +%s)
  [ -f "$STATE/$name.state" ] && read -r fails restarts next < "$STATE/$name.state"
  fails=${fails:-0}; restarts=${restarts:-0}; next=${next:-0}
  if probe "$name"; then
    if [ "$fails" -gt 0 ] || [ "$restarts" -gt 0 ]; then
      [ "$restarts" -gt 0 ] && log "$name recovered"
      rm -f "$STATE/$name.state"
    fi
    return 0
  fi
  fails=$((fails + 1))
  if ! docker inspect -f "{{.State.Running}}" "$ctr" 2>/dev/null | grep -qx true; then
    docker start "$ctr" >/dev/null 2>&1 || true
    log "$name start attempted"
    if wait_up "$name" 5; then
      log "$name recovered"
      rm -f "$STATE/$name.state"
      return 0
    fi
  fi
  if [ "$fails" -lt 2 ] || [ "$now" -lt "$next" ]; then
    echo "$fails $restarts $next" > "$STATE/$name.state"
    return 0
  fi
  restarts=$((restarts + 1))
  local gap=$((120 << (restarts > 4 ? 4 : restarts - 1)))
  [ "$gap" -gt 1800 ] && gap=1800
  echo "$fails $restarts $((now + gap))" > "$STATE/$name.state"
  docker restart "$ctr" >/dev/null 2>&1 || true
  log "$name restart attempted"
  if wait_up "$name" 6; then
    log "$name recovered"
    rm -f "$STATE/$name.state"
  else
    log "$name still down"
    alert_down "$name" "$label is down" "Self-heal could not restart $ctr. Check docker logs $ctr."
  fi
}

if [ "$fixed" = 1 ]; then
  docker start new-api >/dev/null 2>&1 || true
  wait_up new-api 10 && log "new-api up after wal repair"
fi
heal new-api new-api "New API"
heal routing cachedeep-routing "routing proxy"
heal caddy cachedeep-caddy "Caddy"
heal opcpay cachedeep-opcpay "payment service"

# Only revive the admin console when it is installed and was not stopped on purpose.
if docker inspect cachedeep-admin >/dev/null 2>&1 && [ ! -e /opt/cachedeep/data/admin-console/disabled ]; then
  heal admin cachedeep-admin "admin console"
fi
exit 0
