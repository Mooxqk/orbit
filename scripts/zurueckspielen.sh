#!/bin/sh
# Setzt Orbit auf eine Sicherung zurück. Der jetzige Stand bleibt vorher als Sicherung liegen.
#   ./scripts/zurueckspielen.sh                        zeigt die vorhandenen Sicherungen
#   ./scripts/zurueckspielen.sh orbit-2027-02-17.db    spielt diese Sicherung zurück
# Eine heruntergeladene Kopie (Mehr → Sicherung) vorher nach data/backups/ legen.
set -e
cd "$(dirname "$0")/.."
DIR=data/backups

if [ -z "$1" ]; then
  if ! ls "$DIR"/orbit-*.db > /dev/null 2>&1; then
    echo "In $DIR liegt noch keine Sicherung."
    exit 0
  fi
  echo "Sicherungen in $DIR (neueste zuerst):"
  ls -1t "$DIR"/orbit-*.db | while read -r f; do
    echo "  $(basename "$f")   $(date -r "$f" '+%d.%m.%Y %H:%M'), $(du -h "$f" | cut -f1)"
  done
  echo
  echo "Zurückspielen mit: ./scripts/zurueckspielen.sh <Name>"
  exit 0
fi

NAME=$(basename "$1")
if [ ! -f "$DIR/$NAME" ]; then
  echo "Nicht gefunden: $DIR/$NAME" >&2
  echo "Eine heruntergeladene Kopie zuerst nach $DIR/ kopieren." >&2
  exit 1
fi

printf "Orbit wird kurz angehalten und auf den Stand von %s gesetzt.\nDer jetzige Stand bleibt als Sicherung liegen. Weiter? [j/N] " "$NAME"
read -r antwort
case "$antwort" in
  j | J | ja | Ja) ;;
  *) echo "Abgebrochen, nichts geändert."; exit 0 ;;
esac

# Mit Sekunden, damit ein schnelles Rückgängig die eben gespielte Sicherung nicht überschreibt
STAMP=$(date +%Y-%m-%d-%H-%M-%S)
VORHER="orbit-vor-zurueckspielen-$STAMP.db"
if [ -e "$DIR/$VORHER" ]; then
  echo "$DIR/$VORHER gibt es schon. Bitte eine Sekunde warten und noch einmal starten." >&2
  exit 1
fi
# 1. Jetzigen Stand sichern: im laufenden Orbit sauber per VACUUM INTO, sonst die Dateien so wie sie sind
if docker compose exec -T orbit node --no-warnings -e "
require('node:fs').mkdirSync('/data/backups', { recursive: true });
new (require('node:sqlite').DatabaseSync)('/data/orbit.db').exec(\"VACUUM INTO '/data/backups/$VORHER'\");
" 2> /dev/null; then
  :
elif [ -f data/orbit.db ]; then
  mkdir -p "$DIR"
  for f in data/orbit.db data/orbit.db-wal data/orbit.db-shm; do
    if [ -f "$f" ]; then cp "$f" "$DIR/$VORHER${f#data/orbit.db}"; fi
  done
fi
echo "Jetziger Stand gesichert als $DIR/$VORHER"

# 2. Anhalten, Datei tauschen (im Container, damit Besitzer und Rechte stimmen), wieder starten
docker compose stop orbit
docker compose run --rm --no-deps -T orbit node --no-warnings -e "
const fs = require('node:fs');
for (const f of ['/data/orbit.db-wal', '/data/orbit.db-shm']) fs.rmSync(f, { force: true });
fs.copyFileSync('/data/backups/$NAME', '/data/orbit.db');
"
docker compose up -d orbit
echo "Fertig. Orbit läuft wieder mit dem Stand von $NAME."
echo "Rückgängig: ./scripts/zurueckspielen.sh $VORHER"
