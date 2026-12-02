#!/usr/bin/env bash
# Regenerate the README/walkthrough images in docs/screenshots (PNGs and GIFs).
# Starts a throwaway instance with live Open-Meteo weather, builds a lively demo
# state through the API, captures it with Playwright, then assembles the GIFs.
# Needs Google Chrome and python3 with Pillow (pip install pillow) for the GIFs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FRAMES="$(mktemp -d)"
trap 'rm -rf "$FRAMES"' EXIT
E2E_WEATHER=open-meteo E2E_EXTRA_SEED="$ROOT/seed/example_kyoto_2027.json" \
  SCREENSHOTS=1 FRAMES_DIR="$FRAMES" "$ROOT/scripts/e2e.sh" screenshots
PY=""
for c in python3 /usr/bin/python3; do
  if command -v "$c" >/dev/null && "$c" -c 'import PIL' 2>/dev/null; then PY="$c"; break; fi
done
if [[ -z "$PY" ]]; then echo "GIFs skipped: no python3 with Pillow found (pip install pillow)" >&2; exit 1; fi
"$PY" "$ROOT/scripts/make_gif.py" "$FRAMES"/*.json
