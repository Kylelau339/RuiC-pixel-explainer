#!/usr/bin/env bash
# Fail a sidecar deploy if GET /api/admin/detectors is missing from server.js or returns 404.
set -euo pipefail
ROOT="${1:-/opt/cachedeep/opcpay-sidecar}"
SERVER="$ROOT/server.js"
if ! grep -q 'buildAdminDetectors' "$SERVER"; then
  echo "FATAL: $SERVER missing buildAdminDetectors import/route (API-242 detectors)" >&2
  exit 2
fi
if ! grep -q 'adminPath === "/detectors"' "$SERVER"; then
  echo "FATAL: $SERVER missing /detectors adminPath handler" >&2
  exit 2
fi
if [[ ! -f "$ROOT/lib/admin-detectors.js" ]]; then
  echo "FATAL: missing $ROOT/lib/admin-detectors.js" >&2
  exit 2
fi
# Optional live probe when admin env is present
if [[ -f /opt/cachedeep/secrets/newapi-admin.env ]]; then
  set -a
  # shellcheck disable=SC1091
  source /opt/cachedeep/secrets/newapi-admin.env
  set +a
  code=$(curl -sS -m 10 -o /tmp/assert-detectors.json -w "%{http_code}" \
    -H "Authorization: Bearer ${CD_NEWAPI_ADMIN_TOKEN}" \
    -H "New-Api-User: ${CD_NEWAPI_ADMIN_USER_ID}" \
    http://127.0.0.1:8790/api/admin/detectors || true)
  if [[ "$code" != "200" ]]; then
    echo "FATAL: GET /api/admin/detectors HTTP $code (want 200). Body:" >&2
    head -c 400 /tmp/assert-detectors.json >&2 || true
    echo >&2
    exit 3
  fi
  if ! grep -q '"ok":\s*true\|"ok":true' /tmp/assert-detectors.json; then
    echo "FATAL: detectors JSON not ok" >&2
    head -c 400 /tmp/assert-detectors.json >&2
    exit 3
  fi
fi
echo "assert-admin-detectors-route: OK"
