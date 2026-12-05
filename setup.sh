#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Node.js 22.13+ and npm are required. Install them, then run ./setup.sh.' >&2
  exit 1
fi
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 13)) { console.error("Install Node.js 22.13+ for built-in SQLite support."); process.exit(1); }'
npm --prefix backend ci --no-audit --no-fund
npm --prefix frontend ci --no-audit --no-fund
node --input-type=module <<'JS'
import fs from 'node:fs';
if (!fs.existsSync('.env')) {
  fs.copyFileSync('.env.example', '.env', fs.constants.COPYFILE_EXCL);
  fs.chmodSync('.env', 0o600);
  console.log('Created private .env. Add GEMINI_API_KEY for optional AI assistance.');
} else {
  console.log('Existing .env and API key preserved.');
}
const {createConfig} = await import('./backend/src/config.js');
const {openStore} = await import('./backend/src/storage.js');
openStore(createConfig()).close();
console.log('Setup complete. Run ./run-local.sh. The three example CSVs are ready.');
JS
