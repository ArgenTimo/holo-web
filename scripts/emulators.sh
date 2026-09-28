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

# Every start, not only when web/dist is missing: Hosting serves it to the
# phone and to whoever has the share link, including /api-docs, and a build
# left from older code shows them the old UI and an outdated API description.
# Built with this session's PUBLIC_BASE_URL. About 7 s.
info "Building the web UI for Hosting..."
npm run --prefix "$ROOT" build:web

info "PUBLIC_BASE_URL = $PUBLIC_BASE_URL"

# Outlives the exec below; stops with the terminal's Ctrl+C (T5).
start_snapshots

# shellcheck disable=SC2046
exec firebase emulators:start --project demo-holo-web $(emulator_import_flags)
