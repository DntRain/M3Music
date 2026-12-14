#!/usr/bin/env bash
set -euo pipefail

unset ELECTRON_RUN_AS_NODE

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"

if [[ ! -f "$ROOT/apps/server/dist/index.js" || ! -f "$ROOT/apps/web/dist/index.html" ]]; then
  (cd "$ROOT" && npm run build)
fi

exec "$ROOT/apps/desktop/node_modules/.bin/electron" "$ROOT/apps/desktop" "$@"
