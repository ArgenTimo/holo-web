#!/usr/bin/env bash
# `npm run share` — `npm run dev`, reachable from anywhere through one HTTPS
# tunnel to port 5000 (12 §12.2).
#
# Only Hosting is tunnelled: the read-only API and the published files. The
# emulators and the operator console stay on this laptop and its Wi-Fi.
#
# Two modes:
#   quick (default)  — a free trycloudflare.com address, no account. It is new
#                      on every start, so the link has to be sent again.
#   named            — SHARE_TUNNEL_TOKEN and SHARE_PUBLIC_URL in .env: a
#                      Cloudflare tunnel of your own, the same address every
#                      time (12 §12.2.1).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SHARE_DIR="$ROOT/.share"
TOOLS_BIN="$ROOT/.tools/bin"
HOSTING_PORT=5000
mkdir -p "$SHARE_DIR"

# One copy at a time. A second one would fail on the ports anyway — but only
# after overwriting the first one's address and log, and then deleting the
# address on its way out (found 2026-09-28). So both checks come before this
# script touches anything.
if [ -f "$SHARE_DIR/pid" ] && kill -0 "$(cat "$SHARE_DIR/pid")" 2>/dev/null; then
  die "npm run share уже запущен (pid $(cat "$SHARE_DIR/pid")): $(cat "$SHARE_DIR/url" 2>/dev/null || echo 'адрес ещё не получен')"
fi

[ -f "$ROOT/.env" ] || die ".env is missing. Copy .env.example to .env and set OPERATOR_PASSWORD."

# Only the two SHARE_ keys are needed here; dev.sh reads the rest itself.
env_value() { sed -n "s/^$1=//p" "$ROOT/.env" | tail -1 | tr -d "\"'"; }
SHARE_TUNNEL_TOKEN="$(env_value SHARE_TUNNEL_TOKEN)"
SHARE_PUBLIC_URL="$(env_value SHARE_PUBLIC_URL)"

# The same port check dev.sh makes, before a tunnel is opened for nothing.
WEB_PORT="${WEB_PORT:-$(env_value WEB_PORT)}"
WEB_PORT="${WEB_PORT:-5173}"
check_ports

echo $$ >"$SHARE_DIR/pid"

# --- cloudflared ------------------------------------------------------------

# The binary from Cloudflare's GitHub releases, into .tools/ (gitignored), so
# nothing is installed system-wide and no sudo is asked for.
ensure_cloudflared() {
  if command -v cloudflared >/dev/null 2>&1; then
    CLOUDFLARED="$(command -v cloudflared)"
    return
  fi
  CLOUDFLARED="$TOOLS_BIN/cloudflared"
  [ -x "$CLOUDFLARED" ] && return

  local arch
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) arch=amd64 ;;
    Linux-aarch64 | Linux-arm64) arch=arm64 ;;
    *) die "cloudflared не найден. Установите его (macOS: brew install cloudflared) и повторите." ;;
  esac

  info "Скачиваю cloudflared в .tools/bin (один раз)..."
  mkdir -p "$TOOLS_BIN"
  curl -fsSL -o "$CLOUDFLARED.part" \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$arch" ||
    die "Не удалось скачать cloudflared. Проверьте интернет или поставьте его сами."
  chmod +x "$CLOUDFLARED.part"
  mv "$CLOUDFLARED.part" "$CLOUDFLARED"
}

TUNNEL_PID=""
WATCH_PID=""
cleanup_share() {
  for pid in "$WATCH_PID" "$TUNNEL_PID"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -f "$SHARE_DIR/url" "$SHARE_DIR/pid"
}
trap cleanup_share EXIT
# Ctrl+C reaches every process in the terminal's group; the emulators export
# their data on it. A no-op handler (not `trap '' INT`, which children would
# inherit as "ignore") keeps this script alive until dev.sh has finished, and
# the EXIT trap then stops the tunnel.
trap ':' INT

ensure_cloudflared
TUNNEL_LOG="$SHARE_DIR/cloudflared.log"
: >"$TUNNEL_LOG"

if [ -n "$SHARE_TUNNEL_TOKEN" ]; then
  [ -n "$SHARE_PUBLIC_URL" ] ||
    die "SHARE_TUNNEL_TOKEN задан, а SHARE_PUBLIC_URL нет. Впишите в .env адрес, который тоннель публикует (https://...)."
  info "Запускаю именованный туннель Cloudflare → $SHARE_PUBLIC_URL"
  # The token goes through the environment, not argv, where `ps` would show it.
  TUNNEL_TOKEN="$SHARE_TUNNEL_TOKEN" "$CLOUDFLARED" tunnel --no-autoupdate run \
    >>"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID=$!
  SHARE_URL="${SHARE_PUBLIC_URL%/}"
else
  info "Запускаю быстрый туннель Cloudflare к порту $HOSTING_PORT..."
  "$CLOUDFLARED" tunnel --no-autoupdate --url "http://127.0.0.1:$HOSTING_PORT" \
    >>"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID=$!

  SHARE_URL=""
  for _ in $(seq 1 60); do
    SHARE_URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$TUNNEL_LOG" | head -1 || true)"
    [ -n "$SHARE_URL" ] && break
    kill -0 "$TUNNEL_PID" 2>/dev/null || break
    sleep 0.5
  done
  if [ -z "$SHARE_URL" ]; then
    tail -20 "$TUNNEL_LOG" >&2
    die "cloudflared не выдал адрес за 30 секунд (журнал: .share/cloudflared.log)."
  fi
fi

echo "$SHARE_URL" >"$SHARE_DIR/url"
green "Публичный адрес: $SHARE_URL"

# --- the banner, once the API answers through the tunnel -------------------

# Waits for the local service first: asking the public name before the tunnel
# is routable can leave a negative answer in the DNS cache for minutes.
watch_ready() {
  local i
  for i in $(seq 1 600); do
    curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:$HOSTING_PORT/api/v1/health" 2>/dev/null && break
    sleep 1
  done
  for i in $(seq 1 90); do
    if curl -fsS -o /dev/null --max-time 5 "$SHARE_URL/api/v1/health" 2>/dev/null; then
      echo ""
      green "════════════════════════════════════════════════════════════════"
      green " Сервис доступен из интернета. Отправьте другу:"
      green ""
      green "   $SHARE_URL/api/v1/catalog"
      green ""
      green " Описание API для него — docs/SHARING.md, раздел «For the friend»."
      green " Ссылка живёт, пока открыт этот терминал."
      green "════════════════════════════════════════════════════════════════"
      echo ""
      return
    fi
    sleep 2
  done
  red "Туннель поднят, но $SHARE_URL/api/v1/health не отвечает. Журнал: .share/cloudflared.log"
}
watch_ready &
WATCH_PID=$!

# dev.sh's load_env keeps this value over the one in .env for this session.
# Not exec: this script has to outlive it to stop the tunnel.
PUBLIC_BASE_URL="$SHARE_URL" bash "$ROOT/scripts/dev.sh"
