# Bib-Platz automatisch buchen

## Brauche ich das Skript noch? (Cron auf dem Server)

Orbit kann selbst buchen. Welcher Weg gilt, entscheidet allein, ob in Orbit eine Anmeldung bei anny hinterlegt ist (Bib-Platz → „Anmeldung bei anny“):

| Stand in Orbit | Wer bucht | Cron-Job auf dem Server |
| --- | --- | --- |
| Anmeldung bei anny **ist hinterlegt** | Orbit selbst, ohne Skript | Nicht mehr nötig. Das Skript meldet „Orbit bucht für dieses Konto selbst“, tut nichts und meldet auch keinen Stand mehr. Den Cron-Eintrag (`crontab -e`) kannst du löschen. |
| Keine Anmeldung in Orbit | Das Skript, mit `sitzung.json` | Nötig. Ohne den Cron-Job bucht niemand automatisch. |

Orbit und Skript buchen nie beide: Zwei Erneuerer entwerten sich gegenseitig die Anmeldung. Wer zum Orbit-eigenen Buchen wechselt, hinterlegt die Anmeldung in Orbit und nimmt danach den Cron-Job heraus. Wer zurück zum Skript will, entfernt die Anmeldung in Orbit wieder (und legt `sitzung.json` neu auf den Server, weil Orbit die Schlüssel inzwischen erneuert hat).

Meldet das Skript seinen Stand, nennt es den Ablauf der Anmeldung `sitzungBis`. Orbit nimmt diesen Namen und `sessionUntil` an (frühere Orbit-Versionen kannten nur `sessionUntil` und antworteten mit „400: `sessionUntil` fehlt“).

## So arbeitet das Skript

Das Skript holt von Orbit, welche Bib-Zeiten noch offen sind, bucht sie bei anny und meldet jede Buchung an Orbit zurück. Orbit markiert den Tag dann als gebucht und lässt die Lernblöcke darin beim Neuplanen liegen. Es läuft auf dem Server, auch wenn dein Rechner aus ist.

Welche Zeiten gebucht werden, legst du in Orbit unter **Bib-Platz → Einstellungen → Feste Bib-Zeiten pro Woche** fest, zum Beispiel Montag 9:45–14:00 (höchstens 5 Stunden je Zeit). Ohne feste Zeiten richtet sich das Skript nach deinen Lernblöcken.

## So funktioniert es

- **Kein Browser, kein Passwort.** Das Skript spricht die dokumentierte Kunden-Schnittstelle von anny an (`b.anny.eu`, [docs.anny.co](https://docs.anny.co/developers/api-reference/customer)). Ein Browser-Roboter wird von anny gesperrt („403 – blocked“). Das Skript braucht ihn nicht und versucht auch nicht, die Sperre zu umgehen.
- **Anmeldung einmal von Hand.** `node bib-buchen.mjs --anmelden` öffnet einen Browser, du meldest dich mit deinem KIT-Konto an (auch Zwei-Faktor), und die Sitzung landet in `sitzung.json`. Darin stehen Zugangs- und Erneuerungsschlüssel von anny, **nicht** dein KIT-Passwort. Der Zugangsschlüssel gilt nur eine Stunde. Das Skript erneuert ihn selbst und verlängert den Erneuerungsschlüssel dabei um 7 Tage. Solange es mindestens einmal pro Woche läuft, bleibt die Sitzung gültig. Die Datei ist wie ein Passwort zu behandeln (steht in der `.gitignore`).
- **Ablauf pro Zeitraum:** Orbit liefert über `GET /api/library/jobs` die offenen Zeiträume und deine Wunschplätze. Das Skript fragt für jeden Platz in deiner Reihenfolge ab, ob er frei ist, und bucht den ersten freien per Sofortbuchung (`POST /bookings/instant`). Das geschieht immer nacheinander, mit kurzer Pause. Ist kein Wunschplatz frei, nimmt es den ersten freien Platz (mit `"nurWunschplaetze": true` bucht es dann nichts). Erst wenn anny die Buchung bestätigt hat, meldet das Skript sie an Orbit (`POST /api/library/booked`).
- **Stand in Orbit:** Nach jedem echten Lauf (nicht beim Trockenlauf) meldet das Skript an `POST /api/library/status`, was es getan hat (gebucht, noch nicht freigeschaltet, übersprungen, Fehler) und bis wann die Anmeldung bei anny gilt. Orbit zeigt das oben auf der Bib-Seite („Zuletzt gelaufen heute 20:01 Uhr: 1 gebucht“) und schickt eine Mitteilung, wenn sich das Skript seit über einem Tag nicht gemeldet hat oder die Anmeldung in höchstens 2 Tagen abläuft. Dabei erneuert das Skript bei Bedarf den Zugangsschlüssel, auch an Tagen ohne Buchung.
- **Probleme** (Anmeldung abgelaufen, Regel von anny, kein Platz mehr frei) kommen als Push „Bib-Platz nicht gebucht“ aufs Handy.

## Wann öffnen die Plätze?

Beim Lesesaal Naturwissenschaften steht bei anny `advance_booking_period = 3` Tage und `advance_start_time = 20:00`. Die Plätze öffnen also **abends um 20 Uhr**, nicht um Mitternacht (Stand 16.12.2026 nachmittags: bis zum 19.12. frei, den 20.12. sperrt anny noch). Ab 20 Uhr ist wahrscheinlich der Tag in 4 Tagen dran. Das zeigt dir

```sh
node bib-buchen.mjs --pruefen
```

mit den Zeilen „in 4 Tagen: von anny freigeschaltet / noch nicht freigeschaltet“. Darum in Orbit (Bib-Platz → Einstellungen):

- **Tage vorher: 4.** Dann meldet Orbit den Tag in 4 Tagen schon als offen. Vor 20 Uhr sagt anny „noch nicht freigeschaltet“. Das Skript wertet das nicht als Fehler und versucht es später wieder.
- **Erinnerung zum Buchen: 20:00** statt 08:30.

> **Neu:** Orbit kann selbst buchen, mit der Anmeldung des Kontos in Orbit (siehe Haupt-README, „Bib-Platz automatisch buchen“). Für die Anmeldung braucht es dieses Skript nicht: In Orbit fügst du den Wert des anny-Cookies `anny_shop_refresh_token` aus dem Browser ein. Das Skript bleibt als zweiter Weg (`node bib-buchen.mjs --anmelden --annyurl "<Link>"` erzeugt `sitzung.json` zum Hochladen). Ist die Anmeldung in Orbit hinterlegt, bricht das Skript ab, und der Cron-Job kann weg.

## Einrichten

1. In Orbit unter Bib-Platz → Einstellungen „Bib-Platz planen“ und „Automatisch buchen“ einschalten und die Wunschplätze eintragen (einer pro Zeile, der beliebteste zuerst). „Tage vorher“ 4 und Erinnerung 20:00, siehe oben.
2. In Orbit unter Mehr → Siri und Kurzbefehle → „1. Zugangsschlüssel“ auf „Neuen Schlüssel erstellen“ tippen und den Schlüssel (beginnt mit `orb_`) sofort kopieren, er wird nur einmal angezeigt.
3. Auf deinem Rechner im Ordner `scripts/bib-buchen`:
   ```sh
   npm install
   cp config.example.json config.json
   ```
   In `config.json` die Orbit-Adresse und den Schlüssel eintragen (den Schlüssel kannst du auch in die Umgebungsvariable `ORBIT_TOKEN` legen). **Trage nichts in `config.example.json` ein**, die Vorlage ist im Repo, nur `config.json` ist geschützt. `annyUrl` ist die Buchungsseite deines Lesesaals ohne Parameter. Mit `"browserKanal": "msedge"` oder `"chrome"` nimmt `--anmelden` dein installiertes Edge oder Chrome, sonst Playwrights Chromium (`npx playwright-core install chromium`).
4. Einmal anmelden: `node bib-buchen.mjs --anmelden`. Browserfenster, KIT-Anmeldung, bis die Buchungsseite zu sehen ist, dann im Terminal Enter.
5. Prüfen: `node bib-buchen.mjs --pruefen` (bucht nichts) und `node bib-buchen.mjs --trockenlauf` (zeigt, was gebucht würde).
6. Ein Testlauf mit echter Buchung, die gleich wieder storniert wird (30 Minuten):
   ```sh
   node bib-buchen.mjs --testbuchung 2026-12-19T23:15:00+01:00
   ```
   Den Zeitpunkt wählst du so, dass er frei und schon buchbar ist.

## Auf den Server bringen

Auf der Azure-VM ist kein Node installiert, und das ist auch nicht nötig: `lauf.sh` startet das Skript in einem Node-Container (Docker ist ohnehin da). **Kein Browser, kein Chromium.**

```sh
cd ~/orbit-git && git pull
cd scripts/bib-buchen
cp config.example.json config.json
nano config.json    # orbitUrl und orbitToken eintragen
```

Die Sitzungsdatei **vom Rechner** (nicht auf dem Server) hochladen, in PowerShell im Orbit-Ordner:

```powershell
scp scripts/bib-buchen/sitzung.json mooxqk@orbit.belgiumcentral.cloudapp.azure.com:~/orbit-git/scripts/bib-buchen/
```

Auf dem Server prüfen:

```sh
cd ~/orbit-git/scripts/bib-buchen && sh lauf.sh --pruefen
```

Zeitplan (`crontab -e`). Die Server-Uhr läuft auf UTC. 20 Uhr deutscher Zeit sind im Winter 19 Uhr UTC und im Sommer 18 Uhr UTC. Darum laufen die Aufrufe zu beiden Zeiten. Vor der Freischaltung antwortet anny „noch nicht freigeschaltet“, das ist kein Fehler, und es gibt keine Mitteilung. Was schon gebucht ist, kennt Orbit und bucht der nächste Lauf nicht noch einmal:

```
1,6,21,36 18,19 * * * cd ~/orbit-git/scripts/bib-buchen && sh lauf.sh >> lauf.log 2>&1
2 6 * * * cd ~/orbit-git/scripts/bib-buchen && sh lauf.sh >> lauf.log 2>&1
```

Die zweite Zeile (morgens) hält die Sitzung am Leben und fängt Tage ab, die verspätet frei wurden. Der Lauf um 20:36 ist der letzte vor der Warnung: Ist ein Tag dann noch nicht freigeschaltet, bekommst du eine Mitteilung (dann stimmt „Tage vorher“ nicht oder anny hat die Zeit geändert).

Läuft die Sitzung ab (zum Beispiel nach mehr als einer Woche Pause), kommt die Mitteilung aufs Handy. Dann auf dem Rechner `--anmelden` wiederholen und `sitzung.json` neu hochladen. Bei jeder Erneuerung entsteht `sitzung.json.bak` als Sicherung, die ebenfalls in der `.gitignore` steht.

## Grenzen und Hinweise

- anny begrenzt Buchungen auf 5 Stunden, 12 pro Tag und 20 offene. Orbit schneidet die Zeiträume entsprechend. Zeiträume, die schon teilweise gebucht sind, überspringt das Skript und nennt sie in der Ausgabe.
- **Keine Doppelbuchungen:** Vor jeder Buchung gleicht das Skript mit deinen Buchungen bei anny ab. Nach jeder bestätigten Buchung steht sie sofort in `gebucht.json` (noch vor der Meldung an Orbit). Scheitert die Meldung, wird sie beim nächsten Lauf nachgeholt und nichts noch einmal gebucht. Bleibt nach dem Absenden unklar, ob gebucht wurde (Zeitüberschreitung, Serverfehler), sieht das Skript bei anny nach und probiert keinen zweiten Platz.
- Zwei Läufe gleichzeitig verhindert eine Sperrdatei (`.lauf.lock`, nach 6 Minuten gilt sie als übrig geblieben). Alle Anfragen laufen nacheinander mit Pause, nie parallel.
- Lehnt anny wegen einer Regel oder eines Limits ab (zum Beispiel zu viele offene Buchungen), bricht das Skript ab und meldet es, statt alle Plätze durchzuprobieren.
- Die [AGB von anny](https://anny.eu/en/terms) richten sich an Anbieter (die Bibliothek), zu automatischem Buchen steht dort nichts. Die Regeln für Nutzer macht die KIT-Bibliothek. Das Skript bucht nur, was du auch von Hand buchen dürftest, und einen Platz pro Zeitraum.
- Ändert anny die Schnittstelle, scheitert das Skript mit einer Meldung und bucht nichts. Alle Aufrufe stehen in `anny.mjs` und `anny-api.mjs`.
