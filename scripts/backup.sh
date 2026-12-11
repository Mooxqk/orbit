#!/bin/sh
# Sichert die Orbit-Datenbank sofort nach data/backups/ (auch während Orbit läuft).
# Orbit macht das sonst selbst jede Nacht um 3:30 und behält 14 Tage; das Skript braucht es vor allem vor Updates.
set -e
cd "$(dirname "$0")/.."
STAMP=$(date +%Y-%m-%d)
if ! docker compose exec -T orbit node --no-warnings -e "
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
fs.mkdirSync('/data/backups', { recursive: true });
const target = '/data/backups/orbit-$STAMP.db';
if (fs.existsSync(target)) fs.unlinkSync(target);
new DatabaseSync('/data/orbit.db').exec(\"VACUUM INTO '\" + target + \"'\");
const alt = fs.readdirSync('/data/backups').filter((f) => /^orbit-\\d{4}-\\d{2}-\\d{2}\\.db$/.test(f)).sort().reverse().slice(14);
for (const f of alt) fs.unlinkSync('/data/backups/' + f);
"; then
  echo "Sicherung ging nicht: Läuft Orbit? (docker compose ps)" >&2
  exit 1
fi
echo "Gesichert: data/backups/orbit-$STAMP.db"
