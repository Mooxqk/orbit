# Orbit: Ideen und Planung

Stand: 17.12.2026. Es ist ein Vorschlag, keine Zusage: Du entscheidest, was gebaut wird. Was ich nicht belegen konnte, steht jeweils dabei (Wake Lock auf dem iPhone, Fristen beim KIT, CalDAV-Einrichtung, KIT-Stundenplan als iCal).

## Leitidee: Orbit schlägt vor, du entscheidest

Orbit nimmt dir heute viel ab (Plan, Briefing, Umplanen). „So frei wie möglich“ heißt: Du kannst jeden Schritt selbst übernehmen, ändern oder abschalten, ohne dass etwas kaputtgeht. Dazu kommt, dass deine Daten offen bleiben (Export, Schnittstellen) und die App sich an deine Gewohnheiten anpasst und nicht umgekehrt.

## Was es schon gibt (nicht doppelt bauen)

Plan mit Ziehen und „Warum?“, Umplanen bei Termin-Änderung, Tag freinehmen, Rettungsvorschläge, Karteikarten (vereinfachtes SM-2), Altklausuren, Timer mit Pomodoro, Statistik, Wochenrückblick, Übungsblätter, Noten und ECTS, Bib-Platz mit Skript, Mensa, Wetter, Gewohnheiten, Freunde, Siri-Kurzbefehle, Scriptable-Widget, App-Badge, Offline-Warteschlange, Sicherung, ICS-Feed der Lernblöcke, CSV-Export der Zeiten.

Geprüft im Code und **nicht** vorhanden: ICS-Links lesen (nur Google Kalender wird gelesen), „Rückgängig“ (außer bei freien Tagen), anpassbare Startseite, Webhooks, Bildschirm wach halten im Timer, manueller Hell/Dunkel-Schalter (es folgt nur dem Gerät).

## Ideen nach Bereichen

Aufwand: S = unter einem Tag, M = einige Tage, L = über eine Woche.

### 1. Planung selbst steuern

| Idee | Nutzen | Aufwand |
|---|---|---|
| **Umplanen: automatisch, erst fragen oder nie.** Orbit zeigt Änderungen als Vorschlag und du bestätigst mit einem Tipp. Reclaim und Motion verschieben von allein, Akiflow nur auf Wunsch. Beides hat Fans, also einstellbar machen. | Kontrolle, Vertrauen | M |
| **Rhythmen wechseln mit einem Tipp:** „Vorlesungszeit“, „Klausurphase“, „Ferien“ mit eigenen Lernregeln. | Weniger Einstellungen suchen | M |
| **Feste Termine ohne Kalender:** Sport, Hiwi-Job, Ehrenamt als eigene wiederkehrende Zeiten, die der Plan freihält, auch ohne Google. | Plan stimmt ohne Google | M |
| **Beste Konzentrationszeit markieren:** schwere Themen dorthin, leichte in die Lücken. | Bessere Blöcke | M |
| **Blöcke teilen, zusammenlegen, mehrere auswählen.** | Weniger Klicks im Kalender | S bis M |
| **„Nur 5 Minuten“-Start** am nächsten Block: ein Tipp startet einen kurzen Timer, danach darf man aufhören oder weitermachen. | Anfangen fällt leichter | S |
| **Schätzung lernt mit:** Orbit zeigt pro Fach, wie lange du wirklich brauchst im Vergleich zum Plan, und schlägt den Aufwandsfaktor vor. Die Zeiterfassung liefert die Daten schon. | Realistischere Pläne | S bis M |
| **Aufgabe in kleine Schritte teilen** (erst von Hand, später optional mit KI-Vorschlag). Tiimo und Goblin Tools werben damit, dass kleine erste Schritte das Anfangen erleichtern. Das ist Herstellerwerbung, ohne unabhängigen Beleg. | Große Aufgaben verlieren den Schrecken | S (von Hand) |

### 2. Startseite und Bedienung

| Idee | Nutzen | Aufwand |
|---|---|---|
| **Startseite anpassen:** Karten ein- und ausblenden und sortieren. | Direkt „deine“ App | M |
| **Tabs am Handy wählbar** (welche fünf) und Menü sortierbar. | Kürzere Wege | S bis M |
| **„Rückgängig“ überall** (Aufgabe löschen oder abhaken, Block verschieben, Karte bewerten) als Hinweis unten. | Weniger Angst vor Fehlklicks | M |
| **Hell, Dunkel oder Gerät, größere Schrift.** | Lesbarkeit | S |
| **Suche (Strg K) als Befehlsleiste:** „Timer TGI“, „Aufgabe …“, „Tag freinehmen“. | Alles mit der Tastatur | S bis M |
| **Bildschirm im Timer wach halten** (Wake Lock). Safari kann das seit Version 16.4. Für installierte Web-Apps gab es Fehlerberichte, ob es heute geht, ist nicht bestätigt. Auf dem Gerät testen und bei Fehlschlag still weglassen. | Praktisch beim Lernen am Handy | S |

### 3. Lernen

| Idee | Nutzen | Aufwand |
|---|---|---|
| **FSRS statt SM-2** für Karteikarten, mit einstellbarer Ziel-Behaltensrate. Anki bietet es an und nennt weniger Wiederholungen bei gleichem Behalten; konkrete Zahlen (RemNote: 20 bis 30 % weniger) sind Herstellerangaben, ein Simulator-Beitrag im Anki-Forum nennt 8 %. Die TypeScript-Bibliothek `ts-fsrs` ist MIT-lizenziert und braucht Node 20 oder neuer, läuft also auf dem Server. Die aktuelle Version vor dem Einbau prüfen, die Quellen nennen unterschiedliche Stände. Die bisherige Regel „vor der Klausur kürzer“ bleibt als eigene Schicht. | Weniger Wiederholungen | M |
| **Karten importieren und exportieren** (Anki-Paket, CSV). | Nichts bleibt eingesperrt | M |
| **Karten aus Folien erzeugen,** nur auf Wunsch und mit eigenem API-Schlüssel (Server ist klein, ein lokales Modell passt nicht). Du prüfst jede Karte vor dem Speichern. | Spart Abtipparbeit | M bis L |
| **Selbsttest nach jedem Block** („Schreib auf, was du noch weißt“, 3 Minuten). Abfragen gilt in der Lernforschung als eine der wirksamsten Methoden (Meta-Analyse zu Quizzen im Unterricht: etwa eine halbe Standardabweichung). | Bessere Wirkung pro Stunde | S bis M |
| **Verschränktes Lernen** nur als Schalter, die Studienlage ist gemischt, in manchen Fällen kehrt sich der Effekt um. | Optional | S |

### 4. Daten und Offenheit

| Idee | Nutzen | Aufwand |
|---|---|---|
| **Beliebige ICS-Links lesen** (Uni-Termine, ILIAS, iCloud-Kalender, Feiertage). Heute geht nur Google. Wer iCloud nutzt, ist sonst draußen. ILIAS bietet im Kalender einen Abo-Link (iCal-URL) an, die Menüs unterscheiden sich je Installation, beim KIT müsste man nachsehen. Damit kämen Abgabetermine und Kurstermine automatisch. Am einfachsten ist ein öffentlicher ICS-Link. Alternativ geht iCloud über CalDAV (caldav.icloud.com, Apple-ID mit app-spezifischem Passwort), die Bibliothek `tsdav` soll das können, die Einrichtung ist nicht bestätigt. | Kein Google-Zwang | M |
| **Alles exportieren** (ein JSON oder Markdown-Paket, nicht nur Zeiten). | Daten gehören dir | S bis M |
| **Dokumentierte Schnittstelle und Webhooks** („Block erledigt“, „Klausur angelegt“), damit du Orbit mit Kurzbefehlen, Home Assistant oder n8n verbinden kannst. | Eigene Automatik | M |
| **Automatisches Update auf den Server** per GitHub-Aktion nach dem Merge, statt von Hand `git pull` und `update.sh`. Braucht einen eigenen Deploy-Schlüssel mit eng begrenzten Rechten. | Kein SSH mehr nach jedem Merge | M |

Vorbild: Super Productivity (freie Software) hat eine Plugin-Schnittstelle, eine lokale REST-API und optionalen Abgleich über WebDAV oder Nextcloud, aber keine Webhooks. Mit Webhooks wäre Orbit an dieser Stelle weiter.

### 5. Campus

| Idee | Nutzen | Aufwand |
|---|---|---|
| **Anmelde- und Abmeldefristen für Prüfungen** als Felder an der Klausur mit Erinnerung. **Umgesetzt (17.12.2026):** „Anmelden bis“, „Abmelden bis“ und der Haken „Ich bin angemeldet“ im Klausur-Formular, Mitteilung sieben Tage und einen Tag vorher. Beim KIT läuft die Anmeldung im Campus Management oder per E-Mail beim Prüfer. Allgemeine Fristen habe ich nicht gefunden, sie unterscheiden sich je Fakultät und Prüfung. Darum trägst du sie einmal selbst ein (Prüfungsamt oder Campus Help fragen). | Verpasste Frist ist teuer | S bis M |
| **Buchungsskript sichtbar machen:** „zuletzt gelaufen 20:01“, „Sitzung läuft in 5 Tagen ab“ und eine Mitteilung vorher. **Umgesetzt (17.12.2026):** steht auf der Bib-Seite, auch für das Buchen in Orbit selbst. | Vertrauen in die Automatik | S |
| **KVV-Abfahrten** für „wann musst du los“. Es gibt nur inoffizielle Schnittstellen, die sich ohne Ankündigung ändern können, und einen offiziellen Zugang über eine Nutzungsvereinbarung mit dem KVV. | Genauere Abfahrtszeit | M |
| **Seatfinder-Belegung** der KIT-Bibliothek anzeigen. Es gibt keine dokumentierte Schnittstelle. Erst bei der Bibliothek anfragen (infodesk@bibliothek.kit.edu), nicht einfach abgreifen. | Weiß, wo gerade Platz ist | M |
| **Stundenplan aus dem Campus Management:** Das Portal hat einen „Internetkalender (WebCal)“. **Umgesetzt (22.12.2026):** Orbit liest den Link, zeigt Termine und meldet neue oder verschobene Prüfungstermine, dazu Noten aus dem eingefügten Notenspiegel. Einzelheiten und was unbestätigt ist: [docs/CAS.md](CAS.md). Vorlesungen als belegte Zeit im Lernplan fehlen noch. | Vorlesungen automatisch | S bis M |

### 6. Freunde

| Idee | Nutzen | Aufwand |
|---|---|---|
| **Gemeinsame freie Zeit finden** („Wann haben wir beide zwei Stunden?“), ohne dass jemand die Termine des anderen sieht, nur die Schnittmenge. | Lerngruppen leichter | M |
| **Nebeneinander sitzen:** Bib-Zeiten von Freunden vergleichen. | Soziales Lernen | M |

## Grenzen, die man kennen sollte

- **iPhone-App ist eine Web-App.** Mitteilungen gehen, der Badge auch (nur bei installierter App). Es gibt keine Aktionsknöpfe und keine Bilder in Mitteilungen, keinen stillen Hintergrundabgleich und keine Home-Screen-Widgets. Wegen der fehlenden Knöpfe öffnen Mitteilungen die passende Seite, auf der der Knopf dann steht. Seit iOS 26 öffnet jede zum Home-Bildschirm hinzugefügte Seite standardmäßig als Web-App, das ist neutral für uns.
- **Der Server ist klein** (Azure B1s). Kein lokales KI-Modell, kein Browser auf dem Server. Anny blockiert Browser ohnehin, darum läuft die Buchung über die Schnittstelle.
- **Fremde Dienste ohne offizielle Schnittstelle** (KVV, Seatfinder) können jederzeit brechen. Nur als freiwillige Zusätze bauen, die bei Ausfall still wegfallen.

## Vorschlag für die Reihenfolge

1. **Schnelle Gewinne (je ein bis zwei Tage):** „Nur 5 Minuten“, Wake Lock im Timer, Hell/Dunkel-Schalter.
2. **Freiheit in der Bedienung:** „Rückgängig“ überall, Startseite und Tabs anpassen, Befehlsleiste.
3. **Freiheit bei den Daten:** ICS-Links lesen, vollständiger Export, Anki-Import.
4. **Planung nach deinem Willen:** Umplanen mit Rückfrage, Rhythmen, feste Termine ohne Kalender.
5. **Lernwirkung:** FSRS, Selbsttest, Karten aus Folien.
6. **Betrieb:** automatisches Update per GitHub-Aktion.

## Entscheidungen (17.12.2026)

1. **Kalender:** nur Google Kalender. ICS-Links lesen rutscht in der Reihenfolge nach hinten, ist aber für Uni-Termine und ILIAS weiter nützlich.
2. **Umplanen:** von allein und Bescheid geben. Das gibt es schon: Nachtlauf und Kalender-Überwachung planen neu und schicken eine Mitteilung (`jobs.ts`, `calendarWatch`). Offen bleibt nur der Schalter „erst fragen“ für alle, die es anders wollen.
3. **KI:** nur im kleinen Rahmen und nur auf Wunsch. **Jedes Konto trägt seinen eigenen API-Schlüssel ein**, auch Freundes-Konten. Der Schlüssel liegt in der Datenbank des jeweiligen Kontos, wird nie zurückgegeben (nur „gesetzt“ oder „nicht gesetzt“), nie ins Log geschrieben und nicht in die Sicherung für andere sichtbar gemacht. Ohne Schlüssel bleibt die KI-Funktion unsichtbar und alles andere läuft wie bisher.
4. **Gruppen:** Gruppenfunktionen sind erwünscht (gemeinsame freie Zeit, Bib-Zeiten vergleichen).
5. **Bib-Buchen:** Seit dem 17.12.2026 bucht Orbit selbst, pro Konto mit der eigenen anny-Anmeldung (Cookie-Wert aus dem Browser), morgens um 6:02 und abends ab 20:01 (`server/src/services/bib-run.ts`). Das Skript in `scripts/bib-buchen` ist nur noch der zweite Weg zur Anmeldung. Die ersten Antworten von anny zeigen, dass die Plätze rollierend freigeschaltet werden. Der erste echte Buchungsversuch mit dem neuen Weg steht noch aus.
6. **Server aktualisieren:** automatisch per GitHub-Aktion ist möglich (eigener Deploy-Schlüssel nur für `update.sh`), siehe Betrieb.

## Quellen (Stand der Recherche)

- Anki zu FSRS: <https://docs.ankiweb.net/faqs/what-spaced-repetition-algorithm> und Simulator-Beitrag <https://forums.ankiweb.net/t/update-simulator-for-fsrs-to-compare-with-ankis-built-in-scheduler/23793>
- RemNote zu FSRS (Herstellerangabe): <https://help.remnote.com/en/articles/9124137-the-fsrs-spaced-repetition-algorithm>
- Web Push und Badge auf dem iPhone: <https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/> und <https://webkit.org/blog/14112/badging-for-home-screen-web-apps/>
- iOS-PWA-Übersicht: <https://firt.dev/notes/pwa-ios/>
- Änderung bei Web-Apps in iOS 26: <https://heise.de/-10749652>
- Lerntechniken: <https://link.springer.com/article/10.1186/s41235-017-0087-y> und <https://pmc.ncbi.nlm.nih.gov/articles/PMC10950551>
- Reclaim für Studierende: <https://reclaim.ai/blog/student-time-management-app>, Akiflow: <https://akiflow.com/blog/best-time-blocking-apps-2027>
- ts-fsrs: <https://github.com/open-spaced-repetition/ts-fsrs> (Lizenz laut <https://snyk.io/advisor/npm-package/ts-fsrs>)
- Wake Lock in Home-Screen-Web-Apps (Fehlerbericht): <https://bugs.webkit.org/show_bug.cgi?id=254545>, Unterstützung allgemein: <https://caniuse.com/wake-lock>
- iCloud über CalDAV: <https://developer.nylas.com/docs/cookbook/calendar/apple-calendar-api/> und <https://github.com/calcom/tsdav>
- KIT Campus Management (Prüfungsanmeldung): <https://www.studienstart.kit.edu/english/campus-management-portal.php>
- ILIAS-Kalender abonnieren (Beispielanleitung einer Hochschule): <https://ilias.unibe.ch/go/wiki/wpage_15211_2572718>
- Super Productivity: <https://github.com/johannesjo/super-productivity> und <https://super-productivity.com/docs/how-to/>
- Tiimo und Goblin Tools (Herstellerseiten): <https://tiimoapp.com/features> und <https://apps.apple.com/app/id6479981873>
- Seatfinder KIT: <https://www.bibliothek.kit.edu/english/seatfinder.php>
- KVV (inoffizielle Schnittstellen, Nutzungsvereinbarung): <https://www.openhab.org/addons/bindings/kvv/> und <https://www.kvv.de/fileadmin/user_upload/OpenData_Nutzungsvereinbarung.pdf>
- Karten aus Folien, Beispiele: <https://www.remnote.com/feature/ai-flashcards> und <https://awesome.ecosyste.ms/projects/github.com%2Fnilsreichardt%2Fankigpt>

Die Herstellerangaben (Reclaim, Motion, RemNote) sind Werbung und kein Beleg. Wo Zahlen stehen, sind sie als solche gekennzeichnet.
