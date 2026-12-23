#!/usr/bin/env bash
# Med101 emergency backup: website + API on Firebase, independent of Vercel.
# Run from Google Cloud Shell; re-run any time to refresh the backup.
#   --secrets   upload ~/backup.env again after changing a value
set -euo pipefail

WORK=$(mktemp -d)
git clone --depth 1 -b react-rebuild https://github.com/Itzzarp16/Med101 "$WORK/app"
cd "$WORK/app"

if [ ! -f "$HOME/backup.env" ]; then
  cp backup/env.example "$HOME/backup.env"
  echo "Fill in ~/backup.env (nano ~/backup.env), then run this again."; exit 1
fi

npm ci
npm run build
npm --prefix backup/node ci
python3 -m venv backup/python/venv
backup/python/venv/bin/pip install -q -r backup/python/requirements.txt

FB="npx --yes firebase-tools"
if [ "${1:-}" = "--secrets" ] || ! $FB functions:secrets:get BACKUP_ENV >/dev/null 2>&1; then
  $FB functions:secrets:set BACKUP_ENV --data-file "$HOME/backup.env"
fi
$FB deploy --only functions,hosting
echo "Backup live: https://abhishekmed101.space"
