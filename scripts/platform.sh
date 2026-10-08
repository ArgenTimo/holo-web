#!/usr/bin/env bash
# Local API of holo-web for the holo platform (holo-hub): start | stop | restart | status.
# A systemd user unit, holo-web-platform, on 127.0.0.1:${PLATFORM_PORT:-5010}. Needs the stand (scripts/stand-up.sh).
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"; UNIT=holo-web-platform; PORT="${PLATFORM_PORT:-5010}"
WEB_PORT="$(grep -E '^WEB_PORT=' .env 2>/dev/null | cut -d= -f2)"; WEB_PORT="${WEB_PORT:-5173}"
mkdir -p .share
case "${1:-}" in
  start)
    if systemctl --user is-active --quiet "$UNIT"; then echo "уже работает: http://127.0.0.1:$PORT"; exit 0; fi
    npm run -s build --workspace @holo/shared >/dev/null && npm run -s build --workspace @holo/platform >/dev/null || { echo "сборка не удалась"; exit 1; }
    systemctl --user reset-failed "$UNIT" 2>/dev/null || true
    systemd-run --user --unit="$UNIT" --description="holo-web: API для платформы (127.0.0.1:$PORT)" --working-directory="$ROOT/platform" \
      -E "PATH=$PATH" -E "PLATFORM_PORT=$PORT" -E "WEB_PORT=$WEB_PORT" -p Restart=on-failure -p RestartSec=5 -p MemoryMax=1G \
      -p StandardOutput=append:"$ROOT/.share/platform.log" -p StandardError=append:"$ROOT/.share/platform.log" \
      "$(command -v node)" lib/index.js --holo-platform >/dev/null 2>&1   # the flag: stand-up.sh finds the converter by «node lib/index.js»
    echo "API для платформы: http://127.0.0.1:$PORT (консоль http://127.0.0.1:$WEB_PORT)" ;;
  stop) systemctl --user stop "$UNIT" 2>/dev/null; echo "остановлен" ;;
  restart) "$0" stop >/dev/null; "$0" start ;;
  status) if systemctl --user is-active --quiet "$UNIT"; then echo "работает: http://127.0.0.1:$PORT"; else echo "не запущен"; fi ;;
  *) echo "usage: $0 start|stop|restart|status" ;;
esac
