#!/bin/sh
# Neue Version einspielen: Code aktualisieren (z. B. git pull oder Ordner ersetzen), dann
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
