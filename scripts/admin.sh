#!/usr/bin/env bash
# Admin commands: create-user, reset-password, list-users, list-trips, seed, invite, migrate, backup, restore.
#   ./scripts/admin.sh --help
set -euo pipefail
source "$(dirname "$0")/_env.sh"
exec "$PY" -m app.cli "$@"
