#!/usr/bin/env bash
# Restore a backup file. The app must be stopped; it stays stopped afterwards.
#   ./scripts/restore.sh var/backups/planner-YYYYmmdd-HHMMSS.sqlite3
set -euo pipefail
source "$(dirname "$0")/_env.sh"
exec "$PY" -m app.cli restore "$@"
