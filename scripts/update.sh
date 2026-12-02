#!/usr/bin/env bash
# Update dependencies, rebuild the frontend, back up and migrate the database.
# Leaves the app stopped if it was stopped. If it is running, pass --restart to stop/update/start.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RESTART=0
[[ "${1:-}" == "--restart" ]] && RESTART=1
source "$ROOT/scripts/_env.sh"

set +e
"$PY" -m app.ctl status >/dev/null 2>&1
STATUS=$?
set -e
RUNNING=0
[[ $STATUS -ne 3 ]] && RUNNING=1  # 0 = running, 1 = partly running, 3 = stopped
if [[ $RUNNING -eq 1 && $RESTART -eq 0 ]]; then
  echo "The planner is running. Stop it first (./scripts/stop.sh), or run ./scripts/update.sh --restart" >&2
  exit 1
fi
[[ $RUNNING -eq 1 ]] && "$PY" -m app.ctl stop

cd "$ROOT"
if command -v mamba >/dev/null 2>&1; then mamba env update -y -f environment.yml -p "$ENV_PREFIX" --prune
else conda env update -f environment.yml -p "$ENV_PREFIX" --prune; fi
(cd "$ROOT/frontend" && npm ci --no-audit --no-fund && npm run build)
cd "$ROOT/backend"
if [[ -f "$("$PY" -c 'from app.config import get_settings; print(get_settings().db_path)')" ]]; then
  "$PY" -m app.cli backup
fi
"$PY" -m app.cli migrate

if [[ $RUNNING -eq 1 ]]; then
  "$PY" -m app.ctl start
else
  echo "Updated. The planner is still stopped; start it with ./scripts/start.sh"
fi
