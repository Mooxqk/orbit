#!/bin/sh
# Startet bib-buchen.mjs in einem Node-Container. Auf dem Server ist kein Node installiert, Docker reicht.
# Aufruf wie das Skript selbst:  sh lauf.sh [--pruefen] [--trockenlauf] [--testbuchung <Start>]
# Der Container läuft mit deinem Benutzer, damit sitzung.json und die Sperrdatei dir gehören.
cd "$(dirname "$0")" || exit 1
exec docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/app -w /app -e TZ=Europe/Berlin node:22-alpine node bib-buchen.mjs "$@"
