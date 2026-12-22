# Orbit entwickeln

Für alle, die am Code arbeiten. Wie man Orbit benutzt, steht in der [README](../README.md).

## Aufbau

```
server/   Node 22 + TypeScript (Hono, eingebautes SQLite, Web Push, Cron-Jobs)
  src/services/   mensa, weather, google, notion, planner, study, timetracking, tasks, cards, briefing, review, search, ics, push, ilias (+ ilias-kind: Dateiart und Abgabetermin, ilias-text: PDF-Text, ilias-sync: Mitteilung und Blätter, pferd-status), jobs, library, anny, bib-run (Bib-Platz und Buchen), ai, ai-features, ai-briefing (KI auf Wunsch)
  src/routes/     REST-API unter /api
  src/doctor.ts   Einrichtungsprüfung im Terminal (docker compose exec orbit node dist/doctor.js)
  test/           Tests (Vitest), inkl. echtem Mensa-Ausschnitt als Testdaten
  scripts/        Demo-Daten und eine Notion-Attrappe für Tests
  seed/           Fächer, Klausuren und Einstellungen für den ersten Start
web/      React 19 + Vite, installierbare PWA mit Service Worker (offline, Push)
  public/orbit-widget.js   Widget-Skript für Scriptable
pferd/    Container für die ILIAS-Synchronisation (run.py ruft PFERD auf und schreibt den Status nach pferd-status/status.json, holt dort `run-now` ab)
scripts/  einrichten.sh, backup.sh, zurueckspielen.sh, update.sh für den Server; bib-buchen/ (Skript zum Anmelden bei anny und alter Buchungsweg)
docs/     Einrichtung und Screenshots
```

Alles läuft in einem Container. Daten liegen in `data/orbit.db` (SQLite). Externe Quellen: Speiseplan des Studierendenwerks Karlsruhe, Open-Meteo (Wetter), Google Calendar API, Notion API (Version 2025-09-03).

## Entwickeln

```sh
npm install
npm test                 # Server-Tests
npm run typecheck
npm run dev              # Server auf :8080, Web mit Hot Reload auf :5173

# Demo mit Beispieldaten (eigener Ordner, die echte Datenbank bleibt unberührt):
cd server
npm run mock:notion &    # Notion-Attrappe auf :8091 (optional)
export NOTION_TOKEN=demo-token NOTION_API_URL=http://127.0.0.1:8091
ORBIT_DEMO_DIR=/tmp/orbit-demo npx tsx scripts/seed-demo.ts
ORBIT_DB=/tmp/orbit-demo/orbit.db ORBIT_DEMO_EVENTS=/tmp/orbit-demo/events.json \
  ORBIT_ILIAS_DIR=/tmp/orbit-demo/ilias ORBIT_PASSWORD=demo ORBIT_DISABLE_JOBS=1 npm start
```

Beispielansicht (läuft ohne Server, Daten aus `web/beispiel/demo-data.json`, Uhr fest auf `VITE_DEMO_NOW` in `web/.env.demo`):

```sh
npm run build:demo -w web   # dist-demo/ (mehrere Dateien) und dist-demo/orbit-beispiel.html (eine Datei)
# Daten neu aufnehmen, gegen einen laufenden Demo-Server mit Uhr auf demselben Zeitpunkt (braucht playwright-core):
BASE=http://localhost:8100 NOW=2027-01-12T10:05:00+01:00 node web/beispiel/aufnehmen.mjs
```
