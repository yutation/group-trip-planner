#!/usr/bin/env bash
# Run the Playwright end-to-end suite against a throwaway planner instance
# (temporary data directory, separate ports, weather turned off for determinism).
#   ./scripts/e2e.sh                 # all tests
#   ./scripts/e2e.sh collab          # filter
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
PORT="${E2E_PORT:-8010}"
export TP_DATA_DIR="$TMP" TP_SITE_ADDRESS="127.0.0.1:$PORT" TP_PUBLIC_URL="http://127.0.0.1:$PORT"
export TP_BACKEND_PORT="${E2E_BACKEND_PORT:-8766}" TP_WEATHER_PROVIDER="${E2E_WEATHER:-none}"
cleanup() { "$ROOT/scripts/stop.sh" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT

"$ROOT/scripts/admin.sh" migrate >/dev/null
for u in alice bob cara; do
  printf 'password123\n' | "$ROOT/scripts/admin.sh" create-user "$u" --display-name "${u^}" --password-stdin >/dev/null
done
"$ROOT/scripts/admin.sh" seed "$ROOT/seed/boston_thanksgiving_2026.json" --owner alice
if [[ -n "${E2E_EXTRA_SEED:-}" ]]; then "$ROOT/scripts/admin.sh" seed "$E2E_EXTRA_SEED" --owner alice; fi
"$ROOT/scripts/start.sh"
source "$ROOT/scripts/_env.sh"
cd "$ROOT/frontend"
E2E_BASE_URL="$TP_PUBLIC_URL" npx playwright test "$@"
