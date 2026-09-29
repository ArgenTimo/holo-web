#!/usr/bin/env bash
# `npm run friend` — a separate, stable instance of the public API for the
# friend's app (docs/FRIEND-INSTANCE.md).
#
# It is not the dev stand: its own server on its own port, its own tunnel,
# frozen code (bundled into .friend/app at start) and frozen data (a release,
# `npm run friend:release`). Our emulator restarts, rebuilds and half-done
# work never reach it. To give the friend new content: `npm run
# friend:release` — picked up within seconds, the address stays.
#
#   quick (default) — a trycloudflare.com address, new on every start of
#                     this script (not on releases): keep it running.
#   named           — FRIEND_TUNNEL_TOKEN and FRIEND_PUBLIC_URL in .env: a
#                     Cloudflare tunnel of your own, the same address always.
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

FRIEND_DIR="$ROOT/.friend"
APP_DIR="$FRIEND_DIR/app"
PORT="${FRIEND_PORT:-5100}"
mkdir -p "$FRIEND_DIR"

if [ -f "$FRIEND_DIR/pid" ] && kill -0 "$(cat "$FRIEND_DIR/pid")" 2>/dev/null; then
  die "npm run friend уже запущен (pid $(cat "$FRIEND_DIR/pid")): $(cat "$FRIEND_DIR/url" 2>/dev/null || echo 'адрес ещё не получен')"
fi
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  die "Порт $PORT занят. Задайте другой: FRIEND_PORT=5200 npm run friend"
fi
echo $$ >"$FRIEND_DIR/pid"

env_value() { [ -f "$ROOT/.env" ] && sed -n "s/^$1=//p" "$ROOT/.env" | tail -1 | tr -d "\"'" || true; }
FRIEND_TUNNEL_TOKEN="$(env_value FRIEND_TUNNEL_TOKEN)"
FRIEND_PUBLIC_URL="$(env_value FRIEND_PUBLIC_URL)"

# --- frozen code --------------------------------------------------------------

info "Собираю замороженную копию сервера в .friend/app ..."
npm run --prefix "$ROOT" build:shared >/dev/null
node "$ROOT/scripts/render-docs.mjs" >/dev/null
rm -rf "$APP_DIR.next"
mkdir -p "$APP_DIR.next/public"
"$ROOT/node_modules/.bin/esbuild" "$ROOT/scripts/friend/server.ts" --bundle --platform=node --format=cjs \
  --target=node20 --outfile="$APP_DIR.next/server.cjs" --log-level=warning
cp -r "$ROOT/web/public/api-docs" "$APP_DIR.next/public/"
rm -rf "$APP_DIR"
mv "$APP_DIR.next" "$APP_DIR"

# --- data ----------------------------------------------------------------------

if [ ! -f "$FRIEND_DIR/current" ]; then
  info "Выпусков ещё нет — делаю первый из стенда разработки..."
  node "$ROOT/scripts/friend/release.mjs" || die "Не получилось. Запустите стенд (npm run dev или npm run share) и повторите."
fi

# --- tunnel ------------------------------------------------------------------

CLOUDFLARED="$(command -v cloudflared || echo "$ROOT/.tools/bin/cloudflared")"
[ -x "$CLOUDFLARED" ] || die "cloudflared не найден: запустите один раз npm run share (он его скачает) или поставьте сами."

TUNNEL_LOG="$FRIEND_DIR/cloudflared.log"
: >"$TUNNEL_LOG"
TUNNEL_PID=""
SERVER_PID=""
STOPPING=""
cleanup() {
  STOPPING=1
  for pid in "$SERVER_PID" "$TUNNEL_PID"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  rm -f "$FRIEND_DIR/pid" "$FRIEND_DIR/url"
}
trap cleanup EXIT INT TERM

# HTTP/2 over TCP, not QUIC: the QUIC connection dropped every few hours on
# this laptop (the friend saw the API vanish), and some networks block UDP.
if [ -n "$FRIEND_TUNNEL_TOKEN" ]; then
  [ -n "$FRIEND_PUBLIC_URL" ] || die "FRIEND_TUNNEL_TOKEN задан, а FRIEND_PUBLIC_URL нет."
  "$CLOUDFLARED" tunnel --no-autoupdate --protocol http2 run --token "$FRIEND_TUNNEL_TOKEN" >>"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID=$!
  FRIEND_URL="${FRIEND_PUBLIC_URL%/}"
else
  "$CLOUDFLARED" tunnel --no-autoupdate --protocol http2 --url "http://127.0.0.1:$PORT" >>"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID=$!
  FRIEND_URL=""
  for _ in $(seq 1 60); do
    FRIEND_URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$TUNNEL_LOG" | head -1 || true)"
    [ -n "$FRIEND_URL" ] && break
    sleep 1
  done
  [ -n "$FRIEND_URL" ] || { tail -20 "$TUNNEL_LOG" >&2; die "Туннель не поднялся."; }
fi
echo "$FRIEND_URL" >"$FRIEND_DIR/url"

echo ""
green "Инстанс для друга:          $FRIEND_URL"
green "Гид по API:                 $FRIEND_URL/api-docs/guide.html"
green "Swagger:                    $FRIEND_URL/api-docs/"
green "Проверка:                   $FRIEND_URL/api/v1/health"
green "Новый контент другу:        npm run friend:release   (адрес не меняется)"
echo ""

# --- server, restarted if it ever falls ------------------------------------------

while [ -z "$STOPPING" ]; do
  (cd "$APP_DIR" && FRIEND_DIR="$FRIEND_DIR" FRIEND_BASE_URL="$FRIEND_URL" PORT="$PORT" exec node server.cjs) &
  SERVER_PID=$!
  wait "$SERVER_PID" || true
  [ -n "$STOPPING" ] && break
  info "Сервер друга упал — перезапускаю через 2 с."
  sleep 2
done
