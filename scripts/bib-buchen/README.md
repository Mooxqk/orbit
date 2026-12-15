# Bib-Platz automatisch buchen

Das Skript holt von Orbit, welche Bib-Zeiten noch offen sind, bucht sie bei anny und meldet jede Buchung an Orbit zurück. Orbit markiert den Tag dann als gebucht und lässt die Lernblöcke darin beim Neuplanen liegen. Es läuft nachts auf dem Server, auch wenn dein Rechner aus ist.

**Stand:** Der anny-Ablauf ist nach einem Durchlauf von Hand eingebaut (Zeitraum über die Adresse, Platzliste, „Book now“, Bestätigung). Die Auswahl der Plätze ist getestet (`npm test` in diesem Ordner). Der erste echte nächtliche Lauf ist noch offen, siehe „Erster Lauf“.

## So funktioniert es

1. Orbit kennt deine Lernplanung und sagt über `GET /api/library/jobs`, welche Zeiträume der schon buchbaren Tage noch offen sind.
2. Das Skript öffnet pro Zeitraum die anny-Buchungsseite (Start und Ende stehen in der Adresse), liest die freien Plätze und nimmt den ersten aus deiner Wunschliste. Ist keiner frei, nimmt es den ersten freien Platz (mit `"nurWunschplaetze": true` bucht es dann gar nichts).
3. „Book now“ bucht bei anny sofort. Erst wenn anny „Thank you for your booking“ zeigt, meldet das Skript die Buchung an Orbit (`POST /api/library/booked`). Zeigt anny nichts, sieht es in „Meine Buchungen“ nach, bevor es einen Fehler meldet, damit nichts doppelt gebucht wird.
4. Klappt etwas nicht (Anmeldung abgelaufen, Platz weg, Seite geändert), schickt Orbit dir eine Mitteilung „Bib-Platz nicht gebucht“ aufs Handy.

Das Skript kennt dein Passwort nie. Es nutzt eine Sitzungsdatei (`sitzung.json`), die du einmal selbst per Anmeldung erzeugst. Sie steht in der `.gitignore`, behandle sie wie ein Passwort.

## Einrichten

1. In Orbit unter Bib-Platz → Einstellungen „Bib-Platz planen“ und „Automatisch buchen“ einschalten und die Wunschplätze eintragen (einer pro Zeile, der beliebteste zuerst).
2. In Orbit unter Einstellungen → API-Tokens einen eigenen Token „Bib-Skript“ anlegen.
3. Auf deinem Rechner im Ordner `scripts/bib-buchen`:
   ```sh
   npm install
   cp config.example.json config.json
   ```
   In `config.json` die Orbit-Adresse und den Token eintragen (den Token kannst du auch in die Umgebungsvariable `ORBIT_TOKEN` legen). `annyUrl` ist die Buchungsseite deines Lesesaals ohne Parameter. Mit `"browserKanal": "chrome"` nimmt das Skript dein installiertes Chrome, sonst Playwrights eigenes Chromium (`npx playwright-core install chromium`).
4. Einmal anmelden:
   ```sh
   node bib-buchen.mjs --anmelden
   ```
   Es öffnet sich ein Browser. Mit dem KIT-Konto anmelden (auch Zwei-Faktor), bis die Buchungsseite mit dem Buchungsfeld erscheint, dann im Terminal Enter drücken. Die Sitzung liegt jetzt in `sitzung.json`.
5. Ausprobieren, ohne zu buchen:
   ```sh
   node bib-buchen.mjs --trockenlauf
   ```

## Auf den Server bringen

Auf der Azure-VM läuft Orbit in Docker, das Skript läuft daneben direkt auf dem Server (es braucht Node 22 und Chromium, beides gehört nicht in den Orbit-Container).

```sh
# einmalig auf dem Server
git pull
cd scripts/bib-buchen
npm install
npx playwright-core install --with-deps chromium
cp config.example.json config.json   # Orbit-Adresse, Token eintragen
```

Die Sitzungsdatei vom Rechner auf den Server kopieren (dort liegt sie neben dem Skript):

```sh
scp scripts/bib-buchen/sitzung.json DEIN-SERVER:~/orbit-git/scripts/bib-buchen/
```

Zeitplan (`crontab -e`). Die Plätze werden um 0 Uhr für den Tag in drei Tagen buchbar (Orbit-Einstellung „Tage vorher“), darum kurz nach Mitternacht, mit einem zweiten Versuch, falls anny gerade hakt:

```
2 0 * * * cd ~/orbit-git/scripts/bib-buchen && node bib-buchen.mjs >> lauf.log 2>&1
17 0 * * * cd ~/orbit-git/scripts/bib-buchen && node bib-buchen.mjs >> lauf.log 2>&1
```

Der zweite Lauf bucht nur, was nach dem ersten noch offen ist, weil Orbit bereits gemeldete Zeiträume nicht mehr schickt. Zwei Läufe gleichzeitig verhindert eine Sperrdatei (`.lauf.lock`). Die Zeitzone des Servers sollte `Europe/Berlin` sein (`timedatectl`), sonst die Uhrzeiten in der crontab umrechnen.

Läuft die Sitzung irgendwann ab, kommt die Mitteilung aufs Handy. Dann auf dem Rechner `--anmelden` wiederholen und `sitzung.json` neu auf den Server kopieren. Nach jedem fehlerfreien Lauf speichert das Skript die frische Sitzung zurück, das verlängert sie.

## Erster Lauf

- Am Tag vorher `--trockenlauf` auf dem Server ausführen: zeigt, was gebucht würde, und dass Orbit und Token stimmen.
- Den ersten echten Lauf besser selbst anstoßen (nicht erst um 0 Uhr), mit einem einzelnen Zeitraum, und danach bei anny und in Orbit nachsehen. Ein falsch gebuchter Platz lässt sich bei anny über „Meine Buchungen“ stornieren.

## Grenzen und Hinweise

- anny begrenzt Buchungen auf 5 Stunden, 12 pro Tag und 20 offene. Orbit schneidet die Zeiträume entsprechend.
- Zeiträume, die schon teilweise gebucht sind, überspringt das Skript und nennt sie in der Ausgabe, damit nichts doppelt gebucht wird.
- Prüfe, ob die Nutzungsbedingungen von anny automatisches Buchen erlauben. Das Skript bucht nur, was Orbit anfordert, nacheinander und nie parallel.
- Ändert anny die Seite, scheitert das Skript mit einer Meldung und bucht nichts. Die Stellen stehen oben in `anny.mjs`.
