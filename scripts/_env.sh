# Shared setup for the scripts: locate the Conda environment and the backend package.
# shellcheck shell=bash
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_PREFIX="${TP_CONDA_PREFIX:-$ROOT/conda-env}"
if [[ ! -x "$ENV_PREFIX/bin/python" ]] && command -v conda >/dev/null 2>&1; then
  # Fall back to a named environment called "travel-planner".
  named="$(conda env list 2>/dev/null | awk '$1=="travel-planner"{print $NF}')"
  [[ -n "$named" ]] && ENV_PREFIX="$named"
fi
if [[ ! -x "$ENV_PREFIX/bin/python" ]]; then
  echo "Conda environment not found (looked in $ENV_PREFIX). Run ./scripts/install.sh first." >&2
  exit 1
fi
PY="$ENV_PREFIX/bin/python"
export PATH="$ENV_PREFIX/bin:$PATH"
export PYTHONPATH="$ROOT/backend"
export TP_CALLER_CWD="${TP_CALLER_CWD:-$PWD}"  # so relative file arguments still work
cd "$ROOT/backend"
