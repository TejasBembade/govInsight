#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Node.js 20.19+ (or 22+) and npm are required. Install them, then run ./setup.sh.' >&2
  exit 1
fi
if [ ! -x backend/.venv/bin/python ]; then
  task_python=''
  for candidate in python3.12 python3.11 python3.10 python3.9 /usr/bin/python3 python3; do
    if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys; sys.exit(not ((3,9) <= sys.version_info[:2] <= (3,12)))' 2>/dev/null; then
      task_python="$candidate"
      break
    fi
  done
  if [ -z "$task_python" ]; then
    echo 'Install Python 3.12 (recommended), 3.11, 3.10 or 3.9. Python 3.15 is not supported by these pinned data dependencies.' >&2
    exit 1
  fi
  "$task_python" -m venv backend/.venv
fi
backend/.venv/bin/python -m pip install -r backend/requirements.txt
(cd frontend && npm install)
backend/.venv/bin/python - <<'PY'
from pathlib import Path
import secrets
path = Path('.env')
if not path.exists():
    password = secrets.token_urlsafe(18)
    content = Path('.env.example').read_text().replace('ADMIN_PASSWORD=\n', f'ADMIN_PASSWORD={password}\n').replace('SESSION_SECRET=\n', f'SESSION_SECRET={secrets.token_hex(32)}\n')
    path.write_text(content)
    path.chmod(0o600)
    print('Private local configuration created in .env. Keep this file private.')
else:
    print('Existing .env preserved. Configure ADMIN_PASSWORD if blank.')
PY
PYTHONPATH=backend backend/.venv/bin/python -c 'from app.main import initialize_database; initialize_database()'
echo 'Setup complete. Run ./run-local.sh. The three example CSVs are ready immediately.'
