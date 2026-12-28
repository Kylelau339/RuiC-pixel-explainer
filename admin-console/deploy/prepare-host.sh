#!/usr/bin/env bash
# Gives the unprivileged admin console (uid/gid 8795) the host access it needs.
# Run as root on the VPS before starting the container. Safe to run again.
set -euo pipefail
ROOT="${CD_ROOT:-/opt/cachedeep}"
LOGS="${CD_LOG_DIR:-/var/log/cachedeep}"
ID=8795

install -d -o "$ID" -g "$ID" -m 700 "$ROOT/data/admin-console"
install -d -o "$ID" -g "$ID" -m 700 "$ROOT/secrets/od-quota"
install -d -o "$ID" -g "$ID" -m 750 "$ROOT/data/route-mix/runtime"

# SQLite copies the database file's mode onto new WAL and SHM files.
DB="$ROOT/new-api/data/one-api.db"
chgrp "$ID" "$ROOT/new-api/data" "$DB"*
chmod g+rwxs "$ROOT/new-api/data"
chmod g+rw "$DB"*

# setgid keeps new files in the console's group.
PAY="$ROOT/opcpay-sidecar/data"
for dir in "$PAY" "$ROOT/config" "$ROOT/data/route-mix" "$ROOT/data/status-history"; do
  mkdir -p "$dir"
  chgrp "$ID" "$dir"
  chmod g+rxs "$dir"
  find "$dir" -maxdepth 1 -type f \( -gid 0 -o -gid "$ID" \) ! -name ext-binds.json -exec chgrp "$ID" {} + -exec chmod g+r {} +
done
if [ -f "$PAY/invite-ladder.json" ]; then
  chgrp "$ID" "$PAY/invite-ladder.json"
  chmod 640 "$PAY/invite-ladder.json"
fi

install -d -m 755 "$LOGS"
for pair in "cachedeep-self-heal.log:self-heal.log" "od-channel-reaper.log:od-channel-reaper.log"; do
  old="/var/log/${pair%%:*}"
  new="$LOGS/${pair##*:}"
  if [ -f "$old" ] && [ ! -e "$new" ]; then cp -p "$old" "$new"; fi
  touch "$new"
  chmod 644 "$new"
done
if [ -d /etc/logrotate.d ]; then
  cat > /etc/logrotate.d/cachedeep <<ROTATE
$LOGS/*.log {
  weekly
  rotate 8
  maxsize 20M
  compress
  missingok
  notifempty
  copytruncate
}
ROTATE
fi
echo "host prepared for cachedeep-admin"
