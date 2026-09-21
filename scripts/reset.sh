#!/usr/bin/env bash
# Deletes persisted emulator state after confirmation (08 §8.3).
set -euo pipefail

# shellcheck source=scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

if [ ! -d "$EMULATOR_DATA" ]; then
  info "Nothing to reset: $EMULATOR_DATA does not exist."
  exit 0
fi

red "This deletes ALL local emulator state: uploaded models, published files,"
red "Firestore records and the operator account."
echo "  $EMULATOR_DATA"
echo ""
printf 'Type "reset" to confirm: '
read -r answer

if [ "$answer" != "reset" ]; then
  info "Aborted; nothing was deleted."
  exit 1
fi

rm -rf "$EMULATOR_DATA"
green "Deleted. Run 'npm run dev' and then 'npm run seed' to start fresh."
