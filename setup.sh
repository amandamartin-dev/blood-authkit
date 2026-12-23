#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number.parseInt(process.versions.node) >= 22 ? 0 : 1)'; then
  echo '{"ok":false,"error":"node_22_required"}' >&2
  exit 1
fi
exec node scripts/setup.mjs "$@"
