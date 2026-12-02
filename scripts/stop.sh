#!/usr/bin/env bash
# Stop the planner's own processes only (verified by PID file + process identity).
set -euo pipefail
source "$(dirname "$0")/_env.sh"
exec "$PY" -m app.ctl stop
