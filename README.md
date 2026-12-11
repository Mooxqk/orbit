# Orbit

Dein persönlicher Studienassistent fürs KIT: Morgenbriefing, Lernplan mit Google-Calendar-Sync, Zeittracker mit Statistiken, Aufgaben, Mensa und ILIAS. Läuft als installierbare Web-App auf iPhone, iPad und Laptop, der Server auf deinem Raspberry Pi.

![Orbit auf dem iPhone](docs/screenshots/uebersicht.png)

**Ausprobieren ohne Pi:** `orbit-beispiel.html` (liegt neben der Zip) per Doppelklick im Browser öffnen. Das ist die echte Oberfläche mit Beispieldaten an einem Dienstag im Januar. Timer, Lernblöcke abhaken, Aufgaben eintippen und Karteikarten lernen funktionieren, gespeichert wird nichts.

## Was Orbit kann

**Heute**
- Nach der Einrichtung: „In drei Schritten zum Lernplan“. Ein Tipp legt für alle Klausurfächer die typischen Themen an (auf Wunsch mit Karteikarten), dann Kalender verbinden und Vorschau übernehmen.
- Briefing am Morgen und Abend als Mitteilung: Termine, Lernblöcke, fällige Aufgaben, Wetter mit Regenzeiten (nur der Regen, der noch kommt), Mensa-Tipp, Klausur-Countdown, PSE-Fristen, neue ILIAS-Dateien. Am Vorabend und am Klausurtag steht die Klausur vorne, mit Ort und Hilfsmitteln, wenn du sie beim Termin einträgst; am Vorabend mit dem, was du heute geschafft hast, am Klausurtag mit Regen nur, wenn er auf den Hinweg fällt. Die Klausur selbst steht auch im Tagesablauf.
- Abendcheck ab 20 Uhr: Was von heute noch offen ist, hakst du mit Geschafft, Teilweise oder Nicht geschafft ab, auch ohne Timer. Sonst wertet der Nachtlauf um 22:30 die Blöcke als verpasst und plant sie neu ein. War ein schon verpasster Block doch erledigt, plant Orbit sofort neu, damit das Thema nicht doppelt drankommt. Dazu ein laufender Timer zum Stoppen, offene Aufgaben, fällige Karteikarten und das Wetter für morgen.
- „Heute geht nichts?“: Tag freinehmen (krank, Familie), Orbit nimmt die offenen Blöcke raus und verteilt den Stoff auf die übrigen Tage. Rückgängig jederzeit.
- Rückstand: Passt für ein Fach nicht mehr aller Stoff vor die Klausur, zeigt Heute (und der Lernplan), wie viel fehlt und was konkret hilft, schon durchgerechnet: „So 14.02. dazunehmen · +6 h“, „Bis zu 5 Blöcke am Tag · +3 h“. Ein Tipp übernimmt es und plant neu; reicht auch alles zusammen nicht, sagt Orbit das ehrlich und führt zu den Themen des Fachs. Der Morgen-Satz nennt außerdem verpasste Blöcke von gestern, die neu verteilt wurden.
- Nach ein paar Tagen ohne Orbit: „Willkommen zurück“ mit dem, was liegen geblieben ist, und ob der Plan noch aufgeht. Die Abend-Mitteilungen pausieren nach zwei Tagen ohne Orbit, das Morgenbriefing und der Wochenrückblick kommen weiter.
- „Als Nächstes“-Karte mit Timer starten, Erledigt und Verschieben.
- Tagesablauf mit Jetzt-Linie, eigene Termine wie „Schlaf“ ausgeblendet.

**Lernen**
- Auf dem iPhone zeigt Lernen nur heute und morgen, der ganze Plan ist einen Tipp entfernt.
- Fächer mit Fortschritt, Klausurdatum und Ampel (im Plan, knapp, Rückstand), dazu auf einen Blick: Lernzeit der letzten 7 Tage, fällige Karteikarten und das letzte Altklausur-Ergebnis.
- Themenlisten zum Einfügen, aus einer Notion-Seite geladen oder als Vorschlag aus den ILIAS-Folien und deinen Notion-Vorlesungsnotizen. Für TGI, WT, OS und TI (RO und Digitaltechnik) bringt Orbit fertige Vorlagen mit dem typischen Stoff und geschätztem Aufwand mit; was du schon hast, lässt Orbit dabei weg.
- Ist die geplante Zeit für ein Thema geschafft, hakt Orbit es beim Erledigen des Blocks selbst ab. Damit zählt es im Fortschritt und bekommt seine Wiederholungen.
- Deine Notion-Notizen pro Fach, neue Zusammenfassung zu einer ILIAS-Datei mit einem Tipp in Notion anlegen.
- Karteikarten pro Fach mit Wiederholungsplan (SM-2): als Text eintippen (`Frage | Antwort`), aus aufklappbaren Blöcken einer Notion-Seite holen oder mit einem Startpaket von 17 bis 20 Grundbegriffen pro Klausurfach beginnen. Vor der Klausur kommt jede Karte spätestens am Vortag noch einmal dran; was du am Vorabend wiederholt hast, ist am Klausurtag nicht schon wieder fällig. Am Laptop mit Leertaste und 1 bis 4 bedienbar.
- Altklausuren pro Fach: Punkte eintragen (auch mit Komma), Verlauf in Prozent mit Diagramm, Notizen zu Schwachstellen. Nach einem Altklausur-Block oder -Timer fragt Orbit direkt nach dem Ergebnis. Altklausuren, die PFERD aus ILIAS lädt, stehen beim Fach mit Link zu PDF und Lösung, nach Semester sortiert; Orbit schlägt die älteste noch nicht gerechnete vor.
- Nach einer Klausur: Am Tag danach zeigt Heute „WT ist geschrieben“ mit der nächsten Klausur und den offenen Aufgaben des Fachs zum Aufräumen. Das Fach fällt aus Lernplan, Wiederholungen, Timer-Vorschlag, Wochenzielen und dem ECTS-Vergleich heraus. Karteikarten ruhen (im Fach weiter lernbar). Mit einer Nachklausur ist alles wieder dabei.
- PSE als Projektfach ohne Klausur: Fristen und Meilensteine (aus deinem Notion vorbelegt, Zwischenpräsentation und Abschluss noch ohne genaues Datum), Projektzeit gegen den Richtwert aus den ECTS (7 ECTS ≈ 210 h) mit Soll-Strich, Verlauf pro Woche, wofür die Zeit draufging, und die PSE-Aufgaben. Fristen erscheinen im Briefing, im Wochenrückblick und im Kalender-Abo. Steht eine Frist in den nächsten zwei Wochen an, räumt „Lernplan davor freiräumen“ den Fristtag und auf Wunsch ein oder zwei Tage davor von Lernblöcken frei; der Stoff wandert auf die übrigen Tage, und Heute sagt dann „Heute lernfrei für PSE: Zwischenpräsentation“. Jedes Fach lässt sich in den Einstellungen zum Projektfach machen.
- Lernplaner: verteilt offene Themen gleichmäßig auf freie Zeiten vor den Klausuren (fertig eine Woche vor der Wiederholungsphase, wird es knapp, nutzt er jede Lücke; „möglichst früh“ ist einstellbar), lässt Vorlesungen und Termine frei, plant Wiederholungen nach 3, 7 und 14 Tagen und eine Wiederholungsphase vor jeder Klausur. Nutzt Blöcke voll aus (ein Block kann zwei Themen enthalten, die Zeit wird genau angerechnet). In der Klausurphase (Standard: 3 Wochen vor der ersten Klausur) sind mehr Blöcke pro Tag erlaubt, ein Fach im Rückstand darf vor, der Klausurtag bleibt frei, und ist der Stoff durch, plant Orbit Altklausuren ein. Schreibt alles in den Google-Kalender „Orbit Lernen“, ändert beim Neuplanen nur, was sich wirklich ändert, und plant nachts neu, wenn etwas liegen geblieben ist. Hält mittags eine Pause von 45 Minuten zwischen 11:30 und 14 Uhr frei (abschaltbar) und beginnt am Wochenende erst um 10 Uhr (einstellbar). Altklausur-Blöcke tragen den Namen der nächsten noch nicht gerechneten Altklausur aus dem ILIAS-Ordner („OS: Klausur WS22-23 rechnen“). Geänderte Lernregeln gelten sofort, Orbit plant dann gleich neu. Freie Tage (auch Wochen im Voraus) lässt er aus; passt dann nicht mehr alles, sagt er, wie viel fehlt.

**Zeit**
- Timer pro Fach und Tätigkeit (Lernen, Übungsblatt, Programmieren, Altklausur …), Pomodoro, Nachtragen. Ein abgehakter Lernblock zählt auch ohne Timer als Lernzeit (bei „Teilweise“ die Hälfte), außer für die Zeit lief schon ein Timer im selben Fach. In der Liste steht dann „Block abgehakt“ oder „nachgetragen“.
- Statistiken: Zeit pro Fach mit Vergleich zum ECTS-Gewicht (Strich = Anteil, den das Fach nach ECTS bekäme), Veränderung zur Vorwoche, pro Tag und Woche, Tätigkeiten, Plan und Ist, Tageszeiten-Heatmap, Serie, Wochenziele, CSV-Export.
- Prognose bis zur Klausur: rechnet mit deinem Lerntempo der letzten 14 Tage (ohne Vorlesungen) gegen den offenen Stoff und sagt „reicht“, „knapp“ oder „reicht nicht“, mit der Zeit, die pro Tag nötig wäre. Ist für ein Fach noch gar keine Zeit erfasst, steht dort „noch nichts erfasst“ statt einer Prognose.
- Timer vergessen? Lief ein Timer über 4 Stunden, zeigt die Leiste „vergessen?“ und Heute eine Karte zum Stoppen; beim Stoppen fragt Orbit, wann du aufgehört hast. Bis dahin zählen höchstens 4 Stunden in die Statistik, und ein Timer, der tagelang lief, wird beim Stoppen auf 4 Stunden gekürzt statt mit 300 Stunden die Wochenziele zu sprengen.
- Wochenrückblick: Lernzeit gegen Vorwoche, Ziele, geschaffte Themen, Aufgaben und Altklausuren, Ausblick. Sonntags um 19 Uhr als Mitteilung, außer in einer Woche ohne Lernzeit, in der du Orbit auch nicht geöffnet hast (Ferien).

**Aufgaben**
- Schnelleingabe in normaler Sprache: „TGI Blatt 8 Fr 12 Uhr“, „PSE-Meeting jeden Montag 14:00“, „Tutorium Do 14.30 Uhr“, „Mails checken heute Abend“, „Buch zurück bis 3.2“, „Wäsche am Wochenende“, „Rückmeldung zahlen bis Ende Januar“. Fächer auch ausgeschrieben („Betriebssysteme Blatt 6“). „Aufgabe 3.2“ bleibt eine Aufgabe und „Döner holen“ kein Donnerstag.
- Erinnerungen am Vortag und zwei Stunden vorher, Wiederholungen, Prioritäten.
- Optional mit einer Notion-Aufgabendatenbank abgeglichen: Haken in Orbit hakt in Notion ab und umgekehrt.

**Mensa**
- Speiseplan Adenauerring (oder andere Mensa), Linie 1 und 2 ausgeblendet, Lieblingsessen (Curry, Schnitzel, Pizza, Gnocchi) mit Stern und als Tagestipp. Am Wochenende oder in den Ferien sagt Heute, dass zu ist, und nennt schon den Tipp für den nächsten Öffnungstag („Montag: Hausgemachte Gnocchi“).

**Außerdem**
- Startet sofort mit dem letzten Stand und lädt im Hintergrund nach. Funktioniert auch offline oder wenn der Pi gerade nicht läuft (Orbit sagt, welches von beiden). Eingaben in der Zeit (Aufgaben, Haken, Timer, Altklausur-Ergebnisse, Karteikarten-Bewertungen) merkt sich Orbit und sendet sie von selbst, sobald der Pi wieder erreichbar ist, mit der Uhrzeit der Eingabe und ohne Doppelungen.
- Sicherung: jede Nacht automatisch auf dem Pi (14 Tage), zusätzlich vor jedem Update, und als Kopie zum Herunterladen unter Mehr → Sicherung. Zurückspielen mit einem Skript, das den Stand davor aufhebt.
- Fehler erklärt Orbit auf Deutsch und sagt, was zu tun ist, statt „500“ oder „fetch failed“ (z. B. „Mensa nicht erreichbar (Adresse nicht gefunden, hat der Pi Internet?)“).
- Push-Mitteilungen mit Ruhezeit, App-Badge.
- Einrichtungsseite und Einrichtungsskript für den Pi, die zeigen, was noch fehlt.
- Siri-Kurzbefehle: Timer starten und stoppen (Siri darf „T G I“ schreiben), Aufgabe diktieren (Siri sagt zurück, wann sie fällig ist), Briefing und Mensa vorlesen lassen.
- Widget für Homescreen und Sperrbildschirm über die App Scriptable: nächster Termin, Klausur-Countdown, Aufgaben, offene Karteikarten. Ist heute nichts mehr, zeigt es den Anfang von morgen; am Klausurtag „Heute“ statt „0 Tage“.
- Kalender-Abo (webcal) mit Lernblöcken, Klausuren und Aufgaben für den Apple-Kalender, auch ohne Google.
- Auf dem Laptop: Suche über alles mit Strg K, Tastenkürzel (N neue Aufgabe, T Timer, K Karteikarten, 1 bis 5 für die Bereiche, ? für die Übersicht).
- Dunkles und helles Design, Layout für iPhone, iPad und Laptop.

## Einrichten

Die Schritt-für-Schritt-Anleitung steht in **[docs/EINRICHTUNG.md](docs/EINRICHTUNG.md)**. Kurzfassung auf dem Pi:

```sh
./scripts/einrichten.sh      # fragt alles ab, schreibt die .env, startet Orbit, prüft die Einrichtung
```

In Orbit zeigt **Mehr → Einrichtung**, was schon läuft und was noch fehlt.

Ohne Pi, kostenlos online auf einem Azure-for-Students-Server (Frankfurt, https über Caddy, keine Domain nötig): [docs/ONLINE.md](docs/ONLINE.md).

## Aufbau

```
server/   Node 22 + TypeScript (Hono, eingebautes SQLite, Web Push, Cron-Jobs)
  src/services/   mensa, weather, google, notion, planner, study, timetracking, tasks, cards, briefing, review, search, ics, push, ilias, jobs
  src/routes/     REST-API unter /api
  src/doctor.ts   Einrichtungsprüfung im Terminal (docker compose exec orbit node dist/doctor.js)
  test/           Tests (Vitest), inkl. echtem Mensa-Ausschnitt als Testdaten
  scripts/        Demo-Daten und eine Notion-Attrappe für Tests
  seed/           Fächer, Klausuren und Einstellungen für den ersten Start
web/      React 19 + Vite, installierbare PWA mit Service Worker (offline, Push)
  public/orbit-widget.js   Widget-Skript für Scriptable
pferd/    Container für die ILIAS-Synchronisation
scripts/  einrichten.sh, backup.sh, zurueckspielen.sh, update.sh für den Pi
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

## Nächste Ausbaustufen

- Live Activity für den Timer und echtes Siri: braucht eine native iOS-App (SwiftUI, mit dem Mac deines Vaters baubar).
- Zusammenfassungen in Notion automatisch aus den Folien füllen (Claude API, optional).
- Karteikarten automatisch aus Folien oder Notion-Zusammenfassungen vorschlagen lassen (Claude API, optional).
