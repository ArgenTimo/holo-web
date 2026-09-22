#!/usr/bin/env bash
# Points git at scripts/hooks, so the guards live in the repository rather than
# in one person's .git directory.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
git -C "$ROOT" config core.hooksPath scripts/hooks

printf '\033[32m%s\033[0m\n' "core.hooksPath = scripts/hooks"
echo "Активные хуки:"
ls -1 "$ROOT/scripts/hooks"
echo
echo "Отключить: git config --unset core.hooksPath"
