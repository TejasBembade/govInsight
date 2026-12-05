#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -x backend/.venv/bin/python ] || [ ! -d frontend/node_modules ] || [ ! -f .env ]; then
  echo 'Project dependencies or .env are missing. Run ./setup.sh first.' >&2
  exit 1
fi
# Read only port settings as data; never source a credentials file as shell code.
BACKEND_PORT="${BACKEND_PORT:-$(backend/.venv/bin/python -c 'from dotenv import dotenv_values; print(dotenv_values(".env").get("BACKEND_PORT", "8000"))')}"
FRONTEND_PORT="${FRONTEND_PORT:-$(backend/.venv/bin/python -c 'from dotenv import dotenv_values; print(dotenv_values(".env").get("FRONTEND_PORT", "5173"))')}"
export BACKEND_PORT FRONTEND_PORT
backend/.venv/bin/python - <<'PY'
import os, socket, sys
for label in ('BACKEND_PORT', 'FRONTEND_PORT'):
    try:
        port = int(os.environ[label])
        if not 1024 <= port <= 65535:
            raise ValueError()
        with socket.socket() as s:
            # Match the servers' reuse behavior so recently closed sockets allow restart.
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(('127.0.0.1', port))
    except ValueError:
        sys.exit(f'{label} must be an integer from 1024 to 65535.')
    except PermissionError:
        sys.exit(f'Permission denied binding local port {port}. Allow local network/server access, then retry.')
    except OSError:
        sys.exit(f'Port {port} is occupied. Stop its process or change {label} in .env. No processes were killed.')
if os.environ['BACKEND_PORT'] == os.environ['FRONTEND_PORT']:
    sys.exit('Backend and frontend must use different ports.')
PY
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
}
trap cleanup EXIT
trap 'exit 0' INT TERM
backend/.venv/bin/python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port "$BACKEND_PORT" --no-access-log &
pids+=("$!")
(cd frontend && exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$FRONTEND_PORT" --strictPort) &
pids+=("$!")
echo "GovInsight: http://localhost:$FRONTEND_PORT | API docs: http://127.0.0.1:$BACKEND_PORT/docs"
echo 'Press Ctrl+C to stop both services. The three built-in examples contain synthetic data.'
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[1]}" 2>/dev/null; do sleep 2; done
echo 'A service stopped. Review its error above.' >&2
exit 1
