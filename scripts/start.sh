#!/usr/bin/env bash
# Start the planner (backend + app-owned Caddy). Safe to run twice. Nothing starts at boot.
set -euo pipefail
source "$(dirname "$0")/_env.sh"
exec "$PY" -m app.ctl start
