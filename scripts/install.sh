#!/usr/bin/env bash
# One-time setup on Ubuntu: Conda env (Python, Node, Caddy), frontend build, database. Does NOT start the app.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PREFIX="${TP_CONDA_PREFIX:-$ROOT/conda-env}"

if [[ ! -x "$PREFIX/bin/python" ]]; then
  if command -v mamba >/dev/null 2>&1; then SOLVER=mamba
  elif command -v conda >/dev/null 2>&1; then SOLVER=conda
  else echo "Install Miniforge/Conda first: https://github.com/conda-forge/miniforge" >&2; exit 1; fi
  echo "==> Creating Conda environment in $PREFIX"
  "$SOLVER" env create -y -f environment.yml -p "$PREFIX"
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "==> Created .env from .env.example (edit TP_PUBLIC_URL / TP_SITE_ADDRESS for your host)"
fi

source "$ROOT/scripts/_env.sh"
echo "==> Building the frontend"
(cd "$ROOT/frontend" && npm ci --no-audit --no-fund && npm run build)
echo "==> Preparing the database"
"$PY" -m app.cli migrate

cat <<MSG

Installed. Next steps:
  ./scripts/admin.sh create-user <username> --display-name "<Your Name>"
  ./scripts/admin.sh seed seed/boston_thanksgiving_2026.json --owner <username>   # optional sample trip
  ./scripts/start.sh
The app does not start automatically (not at install, not at boot).
MSG
