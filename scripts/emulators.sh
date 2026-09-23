#!/usr/bin/env bash
# Starts the Firebase Emulator Suite only (no web dev server).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

check_prerequisites
load_env
sync_functions_env

info "Building shared and functions..."
npm run --prefix "$ROOT" build:shared
npm run --prefix "$ROOT" build:functions

# The Hosting emulator needs something to serve; a stale or missing build would
# 404 the operator UI, while /api/** keeps working through the rewrite.
if [ ! -f "$ROOT/web/dist/index.html" ]; then
  info "web/dist is empty — building the web UI once so Hosting has something to serve."
  npm run --prefix "$ROOT" build:web
fi

info "PUBLIC_BASE_URL = $PUBLIC_BASE_URL"

# Outlives the exec below; stops with the terminal's Ctrl+C (T5).
start_snapshots

# shellcheck disable=SC2046
exec firebase emulators:start --project demo-holo-web $(emulator_import_flags)
