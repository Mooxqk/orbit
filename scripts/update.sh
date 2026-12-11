#!/bin/sh
# Neue Version einspielen: Code aktualisieren (z. B. git pull oder Ordner ersetzen), dann
set -e
cd "$(dirname "$0")/.."
./scripts/backup.sh || echo "Hinweis: Sicherung übersprungen"
docker compose up -d --build
docker image prune -f >/dev/null
echo "Orbit ist aktualisiert."
