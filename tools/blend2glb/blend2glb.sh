#!/usr/bin/env bash
#
# The same export the converter runs, on one file, without a queue or an
# emulator (04 §4.7, 11 §11.9).
#
#   ./blend2glb.sh <input> <output.glb> [--mode model|animation]
#   ./blend2glb.sh <input.glb> <output.usdz> --usdz [--action NAME]
#   ./blend2glb.sh <input.usdz> --inspect
#
# This is how a question about an export flag gets answered in one command
# instead of one upload. The flags live in the worker's scripts, which this
# invokes directly — so the answer is the answer, not an approximation of it.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../workers/converter/blender"
BLENDER="${BLENDER_BIN:-blender}"

die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

command -v "$BLENDER" >/dev/null 2>&1 || die \
"Blender не найден: «$BLENDER» не запускается.
Установите Blender 4.2+ или задайте BLENDER_BIN (08 §8.1). Проверено на 5.2.2 LTS."

[ -d "$SCRIPTS" ] || die "Не найдены скрипты конвертера: $SCRIPTS"

usage() {
  sed -n '3,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 1
}

[ $# -ge 1 ] || usage

INPUT="$1"; shift
[ -f "$INPUT" ] || die "Нет такого файла: $INPUT"

MODE="model"
ACTION=""
SCRIPT="normalize.py"
OUTPUT=""
INSPECT=0

if [ "${1:-}" = "--inspect" ]; then
  INSPECT=1
  SCRIPT="inspect_usdz.py"
  shift
else
  [ $# -ge 1 ] || usage
  OUTPUT="$1"; shift
fi

while [ $# -gt 0 ]; do
  case "$1" in
    --mode)  MODE="${2:-}"; shift 2 ;;
    --usdz)  SCRIPT="export_usdz.py"; shift ;;
    --clip)  SCRIPT="extract_clip.py"; ACTION="${2:-}"; shift 2 ;;
    --action) ACTION="${2:-}"; shift 2 ;;
    *) die "Неизвестный аргумент: $1" ;;
  esac
done

case "$MODE" in
  model|animation) ;;
  *) die "--mode должен быть model или animation, получено: $MODE" ;;
esac

EXT="${INPUT##*.}"
EXT="$(printf '%s' "$EXT" | tr '[:upper:]' '[:lower:]')"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PARAMS="$WORK/params.json"
RESULT="$WORK/result.json"

python3 - "$PARAMS" "$RESULT" "$INPUT" "$EXT" "$OUTPUT" "$MODE" "$ACTION" <<'PY'
import json, sys
params_path, result_path, input_path, ext, output_path, mode, action = sys.argv[1:8]
params = {
    "input_path": input_path,
    "input_extension": ext,
    "mode": mode,
    "result_path": result_path,
}
if output_path:
    params["output_path"] = output_path
if action:
    params["active_action"] = action
    params["clip_name"] = action
with open(params_path, "w", encoding="utf-8") as handle:
    json.dump(params, handle)
PY

# --factory-startup and no --enable-autoexec: a .blend cannot run its embedded
# scripts (07 §7.1).
"$BLENDER" -b --factory-startup --python "$SCRIPTS/$SCRIPT" -- "$PARAMS" >"$WORK/stdout.log" 2>"$WORK/stderr.log" || true

if [ ! -f "$RESULT" ]; then
  tail -20 "$WORK/stderr.log" >&2
  die "Blender не оставил результата — см. вывод выше."
fi

python3 -m json.tool < "$RESULT"

if [ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["ok"])' "$RESULT")" != "True" ]; then
  echo "--- Blender stderr (хвост) ---" >&2
  tail -20 "$WORK/stderr.log" >&2
  exit 1
fi

if [ "$INSPECT" -eq 0 ] && [ -n "$OUTPUT" ]; then
  printf '\033[32m%s\033[0m\n' "Готово: $OUTPUT ($(du -h "$OUTPUT" | cut -f1))"
fi
