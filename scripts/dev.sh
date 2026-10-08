#!/usr/bin/env bash
# `npm run dev` — emulators with persistence plus the Vite dev server (08 §8.3).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

check_prerequisites
load_env
check_ports
sync_functions_env

info "Building shared, functions and the converter..."
npm run --prefix "$ROOT" build:shared
npm run --prefix "$ROOT" build:functions
npm run --prefix "$ROOT" build:converter

# Every start, not only when web/dist is missing: Hosting serves it to the
# phone and to whoever has the share link, including /api-docs, and a build
# left from older code shows them the old UI and an outdated API description.
# Built with this session's PUBLIC_BASE_URL. About 7 s.
info "Building the web UI for Hosting..."
npm run --prefix "$ROOT" build:web

VITE_PID=""
CONVERTER_PID=""
SNAPSHOT_PID=""

# The emulators export their state when they receive SIGINT. Kill the children
# first so neither can hold the terminal open past that export (08 §8.6).
cleanup() {
  for pid in "$VITE_PID" "$CONVERTER_PID" "$SNAPSHOT_PID"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT INT TERM

info "Starting the Vite dev server on 0.0.0.0:$WEB_PORT..."
npm run --prefix "$ROOT" dev --workspace @holo/web &
VITE_PID=$!

# The converter waits for Firestore, so it can start alongside the emulators
# rather than after them: an unreachable queue is a retry, not a crash (11).
# Under scripts/stand-up.sh the converter is its own supervised unit (holo-converter): starting another one here
# (holo-share restarts this script) left two workers pulling Blender memory side by side.
if systemctl --user is-active --quiet holo-converter 2>/dev/null; then
  info "Converter: the supervised holo-converter unit is running — not starting a second one."
  CONVERTER_PID=""
else
  info "Starting the converter worker..."
  npm run --prefix "$ROOT" start --workspace @holo/converter &
  CONVERTER_PID=$!
fi

start_snapshots

echo ""
green "PUBLIC_BASE_URL = $PUBLIC_BASE_URL"
green "Operator UI (hot reload): http://localhost:$WEB_PORT"
green "Same origin as the phone:  $PUBLIC_BASE_URL"
green "Phone health check:        $PUBLIC_BASE_URL/api/v1/health"
green "Emulator UI (this laptop):  http://127.0.0.1:4000"
green "Snapshots of the data:     every ${EMULATOR_SNAPSHOT_EVERY_S:-120}s into .emulator-data"
green "Output formats:            ${OUTPUT_FORMATS:-glb,usdz,fbx,obj} (obj — только модели)"
echo ""

# shellcheck disable=SC2046
firebase emulators:start --project demo-holo-web $(emulator_import_flags)
