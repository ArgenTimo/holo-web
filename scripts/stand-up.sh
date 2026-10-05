#!/usr/bin/env bash
# Brings the stand up as systemd user units, detached from any terminal or
# editor — after a reboot, a crash, or the user manager restarting:
#
#   bash scripts/stand-up.sh
#
#   holo-share      npm run share: emulators, console, snapshots, tunnel
#   holo-friend     npm run friend: the friend's instance and its tunnel
#   holo-converter  the converter, restarted whenever it dies (npm run share
#                   starts one of its own, unsupervised; it is replaced)
#
# Memory is capped per unit so a runaway stand does not take the desktop
# down with it (2026-10-01). The units are transient: they last until the
# next reboot. Prints the two public addresses at the end.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

green() { printf '\033[32m%s\033[0m\n' "$*"; }
info() { printf '\033[36m%s\033[0m\n' "$*"; }

node --input-type=module -e "
import { isCompleteExport } from './scripts/emulator-snapshot.mjs';
if (!isCompleteExport('.emulator-data') && !isCompleteExport('.emulator-data.prev')) {
  console.error('Нет целого снимка данных (.emulator-data / .prev). Стенд не запускаю: разберитесь сначала.');
  process.exit(1);
}"

run() { # unit, description, memory high, memory max, command...
  local unit=$1 desc=$2 high=$3 max=$4; shift 4
  if systemctl --user is-active --quiet "$unit"; then info "$unit уже работает"; return; fi
  systemctl --user reset-failed "$unit" 2>/dev/null || true
  systemd-run --user --unit="$unit" --description="$desc" --working-directory="$ROOT" \
    -E "PATH=$PATH" -E "HOME=$HOME" -p Restart=on-failure -p RestartSec=15 \
    -p MemoryHigh="$high" -p MemoryMax="$max" -p KillMode=control-group -p TimeoutStopSec=60 \
    -p StandardOutput=append:"$ROOT/$LOG" -p StandardError=append:"$ROOT/$LOG" "$@" >/dev/null
  info "$unit запущен"
}

rm -f .share/pid .friend/pid
# (systemd-run reads the -p before the command as its own option.)
LOG=.share/console.log run holo-share "holo-web: npm run share (emulators, console, snapshots, tunnel)" 8G 10G -p KillSignal=SIGINT npm run share
if ! systemctl --user is-active --quiet holo-friend; then rm -f .friend/url; fi
LOG=.friend/service.log run holo-friend "holo-web: friend instance (port 5100 + tunnel)" 1G 2G npm run friend

info "Жду API, консоль и туннель..."
until curl -sf -o /dev/null -m 5 http://127.0.0.1:5000/api/v1/health && curl -sf -o /dev/null -m 5 http://127.0.0.1:5175/ \
  && [ -s .share/url ] && curl -sf -o /dev/null -m 8 "$(cat .share/url)/api/v1/health"; do sleep 5; done
until [ -s .friend/url ] && curl -sf -o /dev/null -m 8 "$(cat .friend/url)/api/v1/health"; do sleep 5; done

# The converter: npm run share's own is replaced by a supervised one, with
# its environment.
if ! systemctl --user is-active --quiet holo-converter; then
  until pgrep -f '^node lib/index.js$' >/dev/null; do sleep 2; done
  own=$(pgrep -f '^node lib/index.js$' | head -1)
  envargs=()
  while IFS= read -r line; do envargs+=(-E "$line"); done < <(tr '\0' '\n' <"/proc/$own/environ" | grep -E '^[A-Za-z_][A-Za-z0-9_]*=')
  pkill -TERM -f '^node lib/index.js$' || true
  sleep 3
  systemctl --user reset-failed holo-converter 2>/dev/null || true
  systemd-run --user --unit=holo-converter --description="holo-web: converter worker" \
    --working-directory="$ROOT/workers/converter" "${envargs[@]}" -p Restart=always -p RestartSec=10 \
    -p MemoryHigh=6G -p MemoryMax=8G -p StandardOutput=append:"$ROOT/.share/console.log" \
    -p StandardError=append:"$ROOT/.share/console.log" "$(command -v node)" lib/index.js >/dev/null
  info "holo-converter запущен"
fi

echo
green "Стенд поднят."
green "  консоль:            http://localhost:5175"
green "  ссылка для телефона: $(cat .share/url)"
green "  ссылка для друга:    $(cat .friend/url)"
green "  конвертеров: $(pgrep -fc '^(\S*/)?node lib/index.js$')"
