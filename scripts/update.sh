#!/bin/sh
# Neue Version einspielen: sichert die Datenbank, holt den neuesten Code (git pull, nur bei einem Git-Ordner) und baut neu.
# Wurde der Ordner stattdessen kopiert oder ersetzt, entfällt der Pull.
set -e
cd "$(dirname "$0")/.."
./scripts/backup.sh || echo "Hinweis: Sicherung übersprungen"
# Neuesten Code holen (nur bei einem Git-Ordner; bei kopiertem Ordner entfällt das)
if [ -d .git ]; then
  git pull --ff-only
fi
docker compose up -d --build
docker image prune -f >/dev/null
echo "Orbit ist aktualisiert."
