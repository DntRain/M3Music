#!/usr/bin/env bash
set -euo pipefail

unset ELECTRON_RUN_AS_NODE

ROOT="/home/DontRain/Projects/m3"

if [[ ! -f "$ROOT/apps/server/dist/index.js" || ! -f "$ROOT/apps/web/dist/index.html" ]]; then
  (cd "$ROOT" && npm run build)
fi

exec "$ROOT/apps/desktop/node_modules/.bin/electron" "$ROOT/apps/desktop" "$@"
