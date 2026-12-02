#!/usr/bin/env bash
# Online SQLite backup (safe while running). Does not start or stop the app.
#   ./scripts/backup.sh [--dest DIR] [--keep N]
set -euo pipefail
source "$(dirname "$0")/_env.sh"
exec "$PY" -m app.cli backup "$@"
