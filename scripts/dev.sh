#!/usr/bin/env bash
# `npm run dev` — emulators with persistence plus the Vite dev server (08 §8.3).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

check_prerequisites
load_env
sync_functions_env

info "Building shared and functions..."
npm run --prefix "$ROOT" build:shared
npm run --prefix "$ROOT" build:functions

if [ ! -f "$ROOT/web/dist/index.html" ]; then
  info "web/dist is empty — building the web UI once so Hosting has something to serve."
  npm run --prefix "$ROOT" build:web
fi

VITE_PID=""

# The emulators export their state when they receive SIGINT. Kill Vite first so
# it cannot hold the terminal open past that export (08 §8.6).
cleanup() {
  if [ -n "$VITE_PID" ] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

info "Starting the Vite dev server on 0.0.0.0:5173..."
npm run --prefix "$ROOT" dev --workspace @holo/web &
VITE_PID=$!

echo ""
green "PUBLIC_BASE_URL = $PUBLIC_BASE_URL"
green "Operator UI (hot reload): http://localhost:5173"
green "Same origin as the phone:  $PUBLIC_BASE_URL"
green "Phone health check:        $PUBLIC_BASE_URL/api/v1/health"
green "Emulator UI:               http://localhost:4000"
echo ""

# shellcheck disable=SC2046
firebase emulators:start --project demo-holo-web $(emulator_import_flags)
