# Orbit – Hinweise für Claude

Persönlicher Studienassistent (PWA) für Max, Student am KIT. Server Node 22 + TypeScript (Hono, `node:sqlite`, web-push, croner), Web React 19 + Vite. Aufbau und Demo-Befehle stehen in `docs/ENTWICKELN.md`, die Nutzeranleitung in `README.md`.

## Sprache

- Max schreibt Deutsch. Oberflächentexte, Fehlermeldungen (auch API-Fehler wie 409), Commit-Nachrichten und Doku auf Deutsch.
- Texte ausschreiben: „37 Tage“ statt „37 T“, „Server“ statt „Pi“. Aufzählungen mit `andList` („a, b und c“).

## Befehle (im Hauptordner)

```sh
npm install
npm test            # Server-Tests (Vitest, TZ=Europe/Berlin setzt server/vitest.config.ts, läuft auch unter Windows)
npm run typecheck   # Server und Web
npm run dev         # Server :8080, Web :5173
npm test -w server -- test/planner.test.ts --reporter=dot   # nur eine Testdatei, kurze Ausgabe
```

Tests über die npm-Skripte starten. Die Zeitzone setzt die Vitest-Konfiguration, ein `TZ=` vor dem Befehl ist nicht nötig (und unter Windows nicht möglich). Beim Arbeiten nur die betroffenen Testdateien laufen lassen; vor jedem Commit `npm test` und `npm run typecheck`.

Routen liegen in `server/src/routes/`: `api.ts` enthält nur Fehlerbehandlung, die öffentlichen Routen (health, auth, google/callback, feed) und die Anmeldeprüfung, danach hängt es die Gruppen ein. Neue geschützte Routen gehören in die passende Gruppe, nie vor die Anmeldeprüfung in `api.ts`: `briefing` (Heute, Briefing, Wochenrückblick, Widget), `alltag` (Bib-Platz, Mensa, Wetter, Countdowns, Gewohnheiten), `subjects` (Fächer, Klausuren, Themen, Meilensteine, Projekt), `studies` (Module, ECTS), `plan` (Lernplan, Blöcke, Vorlesungsfreie Zeit), `tasks`, `time` (Zeiterfassung), `calendar` (Google, Kalender-Abo), `settings` (Einstellungen, Tokens, Push, Sicherung, Suche, Einrichtung), `ilias`, `shortcuts` (Siri), `accounts-routes` (Freundes-Konten); gemeinsame Helfer in `shared.ts`.

Große Dateien (`web/src/pages/Sheets.tsx`, `server/src/services/study.ts`, rund 700 Zeilen und mehr) erst mit grep durchsuchen und dann nur den passenden Ausschnitt lesen. `package-lock.json`, `web/beispiel/demo-data.json` und `docs/screenshots/` sind für Claude gesperrt (`.claude/settings.json`).

## Datenbank

- Migrationen sind die Liste `MIGRATIONS` in `server/src/db.ts`, Stand über `PRAGMA user_version`. Neue Migration nur hinten anhängen, mit Kommentar `// N: …`; bestehende nie ändern. Vor jeder Migration läuft automatisch eine Sicherung.
- Mehrere Konten (`server/src/accounts.ts`, `multi.ts`): jedes Konto hat eine eigene DB-Datei. Was Freunde sehen sollen (Freunde, Treffen, Profile), liegt in der Hauptdatenbank (`social.ts`, `profile.ts`).
- Nur das Hauptkonto ist Admin (legt Freundes-Konten an). Freundes-Konten haben kein Notion.

## Fallstricke

- Notion-API-Version ist fest `2025-09-03` (`services/notion.ts`).
- Mensa: Die echte Seite hat mehrere Linien mit gleichem Namen ([pizza]werk, Cafeteria). Nach Name gruppieren, sonst doppelte React-Keys. Nachtisch und Beilagen sind nie der Tipp; der Linienname zählt nur beim [kœri]werk.
- CSS-Klasse `.tip` ist der Diagramm-Tooltip (position absolute), nicht für anderes verwenden.
- Symbole, Manifest und Favicon brauchen `Cross-Origin-Resource-Policy: cross-origin`, sonst zeigt iOS kein Home-Bildschirm-Symbol.
- `.dockerignore` schließt nur `/demo` und `/server/demo` aus, nicht `web/src/demo` (wird für den Build gebraucht).
- Google-Abgleich: `applyPlan` und `syncBlocksToGoogle` laufen nacheinander, nie parallel (sonst doppelte Kalendereinträge).
- Hauptkonto-Name/-Passwort: Werte aus der App gelten, solange `ORBIT_NAME`/`ORBIT_PASSWORD` in der `.env` unverändert bleiben. Eine geänderte `.env` gewinnt (Notfallweg bei vergessenem Passwort).
- Navigation am Handy und Desktop kommt aus `web/src/components/nav.ts`.

## Demo und Klicktests

- Demo-Daten nur in einen Ordner mit „demo“ im Namen (`ORBIT_DEMO_DIR`), nie in die echte DB. `ORBIT_DEMO_EVENTS` ersetzt Google, `npm run mock:notion -w server` ist die Notion-Attrappe (Port 8091, Token `demo-token`).
- Vor dem Neustart der Attrappe alte Prozesse mit `pkill -f mock-notion` beenden, sonst läuft der alte Stand weiter.
- Wenn `docs/screenshots/` oder die Beispielansicht (`web/beispiel/`) betroffen ist, mitziehen.

## Betrieb

- Läuft per Docker Compose auf einer Azure-VM (Caddy für HTTPS). Update auf dem Server: `cd ~/orbit-git && git pull && docker compose up -d --build` (oder `scripts/update.sh`, sichert vorher).
- Nach einem Push muss Max selbst updaten. In der Antwort an ihn sagen, dass ein Update nötig ist.
- Keine Geheimnisse committen (`.env`, `pferd/login.txt`, `pferd/pferd.cfg`, `data/`).

## Arbeiten mit AutoMode (Tokens sparen)

- AutoMode stuft Aufgaben nach Risiko ein und hängt bei Fehlern frische Agenten an. Wörter wie Anmeldung oder Geheimnisse (zum Beispiel bei `api.ts`) heben das Risiko an.
- Für einen einzelnen Auftrag ohne Workflow und Zusatz-Agenten: Prompt mit `am:direct` beginnen. Für die ganze Sitzung: `/automode off`.
- Eine Sitzung pro Aufgabe, Bereich im Auftrag nennen, Branch pro Aufgabe, danach Pull-Request mit `gh`.
- Zur Orientierung zuerst den Code-Graph nutzen (`graphify-out/`, lokal erzeugt und nicht im Repo): `/graphify query "<Frage>"`. Nach größeren Umbauten `/graphify . --update`.
