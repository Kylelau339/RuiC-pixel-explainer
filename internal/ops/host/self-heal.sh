#!/bin/bash
set -u
LOG=${CD_SELF_HEAL_LOG:-/var/log/cachedeep/self-heal.log}
mkdir -p "$(dirname "$LOG")"
DATA=/opt/cachedeep/new-api/data
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$LOG"; }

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

if [ "$fixed" = 1 ] || ! curl -sf -m 4 http://127.0.0.1:3001/api/status >/dev/null; then
  docker start new-api >/dev/null 2>&1 || true
  ok=0
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    if curl -sf -m 3 http://127.0.0.1:3001/api/status >/dev/null; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" = 1 ]; then
    [ "$fixed" = 1 ] && log "new-api up after wal repair"
  else
    docker restart new-api >/dev/null 2>&1 || true
    log "new-api restart attempted"
  fi
fi

if ! curl -sf -m 4 http://127.0.0.1:8788/health >/dev/null; then
  docker start cachedeep-routing >/dev/null 2>&1 || true
  sleep 3
  if ! curl -sf -m 4 http://127.0.0.1:8788/health >/dev/null; then
    docker restart cachedeep-routing >/dev/null 2>&1 || true
    sleep 3
  fi
  if curl -sf -m 4 http://127.0.0.1:8788/health >/dev/null; then
    log "routing recovered"
  else
    log "routing still down"
  fi
fi

if ! docker inspect -f "{{.State.Running}}" cachedeep-caddy 2>/dev/null | grep -qx true; then
  docker start cachedeep-caddy >/dev/null 2>&1 || true
  log "caddy start attempted"
fi
if ! docker inspect -f "{{.State.Running}}" cachedeep-opcpay 2>/dev/null | grep -qx true; then
  docker start cachedeep-opcpay >/dev/null 2>&1 || true
  log "opcpay start attempted"
fi

# The console cannot report its own outage, so mail it from here at most every 6 hours.
alert_admin_down() {
  # Kept in a root-only directory so the console user cannot redirect this write.
  local dir=/var/lib/cachedeep-self-heal
  install -d -o root -g root -m 700 "$dir" || return 0
  local stamp="$dir/admin-down-alerted"
  [ -n "$(find "$stamp" -mmin -360 2>/dev/null)" ] && return 0
  local key from to
  key=$(sed -n 's/^RESEND_API_KEY=//p' /opt/cachedeep/secrets/resend.env 2>/dev/null | tr -d '"\r' | head -1)
  [ -n "$key" ] || return 0
  from=$(sed -n 's/^RESEND_FROM=//p' /opt/cachedeep/secrets/resend.env 2>/dev/null | tr -d '"\r' | head -1)
  to=$(sed -n 's/^CD_ADMIN_ALERT_TO=//p' /opt/cachedeep/secrets/admin-console.env 2>/dev/null | tr -d '"\r' | head -1)
  if printf 'Authorization: Bearer %s\n' "$key" | curl -sf -m 10 https://api.resend.com/emails -H @- -H 'Content-Type: application/json' \
    -d "{\"from\":\"${from:-CacheDeep <noreply@cachedeep.com>}\",\"to\":[\"${to:-CacheDeep@outlook.com}\"],\"subject\":\"[CacheDeep] admin console is down\",\"text\":\"Self-heal could not restart cachedeep-admin. Check docker logs cachedeep-admin.\"}" >/dev/null; then
    touch "$stamp"
    log "admin down alert sent"
  fi
}

# Only revive the admin console when it is installed and was not stopped on purpose.
if docker inspect cachedeep-admin >/dev/null 2>&1 && [ ! -e /opt/cachedeep/data/admin-console/disabled ]; then
  if ! curl -sf -m 4 http://127.0.0.1:8795/healthz >/dev/null; then
    docker start cachedeep-admin >/dev/null 2>&1 || true
    sleep 3
    if ! curl -sf -m 4 http://127.0.0.1:8795/healthz >/dev/null; then
      docker restart cachedeep-admin >/dev/null 2>&1 || true
      sleep 3
    fi
    if curl -sf -m 4 http://127.0.0.1:8795/healthz >/dev/null; then
      log "admin recovered"
    else
      log "admin still down"
      alert_admin_down
    fi
  fi
fi
