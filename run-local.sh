#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d backend/node_modules ] || [ ! -d frontend/node_modules ] || [ ! -f .env ]; then
  echo 'Dependencies or .env are missing. Run ./setup.sh first.' >&2
  exit 1
fi
exec node backend/src/run-local.js
