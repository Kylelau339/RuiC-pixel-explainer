#!/usr/bin/env bash
# Fail a sidecar deploy if Admin Ops detectors OR 數據看板 usage API is missing.
# Prefer running after ANY LIVE server.js change (prefs: Admin overlay no-clobber).
set -euo pipefail
ROOT="${1:-/opt/cachedeep/opcpay-sidecar}"
SERVER="$ROOT/server.js"
BASE="${ASSERT_SIDECAR_BASE:-http://127.0.0.1:8790}"

fail() { echo "FATAL: $*" >&2; exit "${2:-2}"; }

[[ -f "$SERVER" ]] || fail "missing $SERVER"

# --- Ops detectors (API-242) ---
grep -q 'buildAdminDetectors' "$SERVER" || fail "$SERVER missing buildAdminDetectors import/route (API-242 detectors)"
grep -q 'adminPath === "/detectors"' "$SERVER" || fail "$SERVER missing /detectors adminPath handler"
[[ -f "$ROOT/lib/admin-detectors.js" ]] || fail "missing $ROOT/lib/admin-detectors.js"

# --- Admin 數據看板 usage (API-243) ---
grep -q 'buildAdminUsageBoard' "$SERVER" || fail "$SERVER missing buildAdminUsageBoard import (API-243 usage board)"
grep -q 'pathname === "/admin/usage"' "$SERVER" || fail "$SERVER missing /admin/usage handler (API-243)"
[[ -f "$ROOT/lib/admin-usage-board.js" ]] || fail "missing $ROOT/lib/admin-usage-board.js"

# Static route presence OK — optional live probes
code_u=$(curl -sS -m 10 -o /tmp/assert-usage-unauth.json -w "%{http_code}" \
  "$BASE/api/pay/admin/usage" || true)
# Must NOT be 404 not_found (route missing). 401/503 are OK without session/token.
if [[ "$code_u" == "404" ]]; then
  fail "GET /api/pay/admin/usage HTTP 404 (route missing). Body: $(head -c 200 /tmp/assert-usage-unauth.json)" 3
fi

if [[ -f /opt/cachedeep/secrets/newapi-admin.env ]]; then
  set -a
  # shellcheck disable=SC1091
  source /opt/cachedeep/secrets/newapi-admin.env
  set +a
  code=$(curl -sS -m 10 -o /tmp/assert-detectors.json -w "%{http_code}" \
    -H "Authorization: Bearer ${CD_NEWAPI_ADMIN_TOKEN}" \
    -H "New-Api-User: ${CD_NEWAPI_ADMIN_USER_ID}" \
    "$BASE/api/admin/detectors" || true)
  if [[ "$code" != "200" ]]; then
    echo "WARN: GET /api/admin/detectors HTTP $code (want 200 with admin PAT). Body:" >&2
    head -c 400 /tmp/assert-detectors.json >&2 || true
    echo >&2
    # PAT may not satisfy session gate — only fail hard on 404 (missing route)
    if [[ "$code" == "404" ]]; then
      fail "GET /api/admin/detectors HTTP 404 (route missing)" 3
    fi
  else
    if ! grep -q '"ok":\s*true\|"ok":true' /tmp/assert-detectors.json; then
      fail "detectors JSON not ok" 3
    fi
  fi
fi

echo "assert-admin-detectors-route: OK (detectors + usage board)"
