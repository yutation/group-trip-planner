#!/usr/bin/env bash
# Show whether the backend and Caddy are running and healthy. Exit code 0 = running, 3 = stopped.
set -euo pipefail
source "$(dirname "$0")/_env.sh"
exec "$PY" -m app.ctl status
