# Orbit

Dein Assistent fürs Studium am KIT. Orbit plant deine Lernzeit um Vorlesungen und Termine herum, sagt dir morgens, was ansteht, und hat Übungsblätter, Aufgaben, Mensa und Freunde an einem Ort. Orbit ist eine App für iPhone, iPad und Laptop. Der Server läuft bei dir: auf einem eigenen Rechner oder auf einem kostenlosen Cloud-Server.

![Orbit auf dem iPhone](docs/screenshots/uebersicht.png)

## Der Gedanke dahinter

Du sagst Orbit einmal, welche Fächer und Klausuren du hast. Orbit verteilt dann den Stoff auf deine freien Zeiten und passt den Plan an, wenn sich etwas ändert. Du musst nur drei Dinge tun: morgens schauen, lernen, abends abhaken.

## Loslegen

1. Orbit in Safari öffnen und über **Teilen › Zum Home-Bildschirm** hinzufügen. Starte Orbit danach immer vom Home-Bildschirm, sonst kommen keine Mitteilungen.
2. **Einstellungen › Mitteilungen › Aktivieren.**
3. Auf **Heute** führt dich „In drei Schritten zum Lernplan“ durch den Rest: Themen pro Fach anlegen, Google Kalender verbinden, Plan übernehmen.

## Jeden Tag

- **Morgens** kommt das Briefing als Mitteilung: Termine, Lernblöcke, Wetter, Mensa-Tipp und wann du losmusst. Ein Tipp darauf öffnet es ganz.
- **Vorlesen:** Beim Briefing liest dich Orbit durch den Tag und sagt Uhrzeiten und Daten in Worten („vierzehn Uhr fünfzehn“). Unter **Einstellungen → Vorlesestimme** wählst du die Stimme (automatisch die beste deutsche des Geräts), Tempo, Tonhöhe und Lautstärke und hörst eine Probe. Orbit nutzt nur Stimmen deines Geräts. Auf dem iPhone klingen „Premium“- und „Erweitert“-Stimmen viel besser: Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen → Deutsch.
- **Tagsüber** startest du auf Heute bei „Als Nächstes“ den Timer, danach tippst du auf Erledigt. Aufgaben tippst du einfach ein, zum Beispiel „TGI Blatt 8 Fr 12 Uhr“.
- **Ab 20 Uhr** hakst du im Abendcheck ab, was von heute noch offen ist. Was liegen bleibt, plant Orbit in der Nacht neu ein.

## Wenn etwas dazwischenkommt

- **Ein Termin fällt weg oder kommt dazu:** Orbit merkt das innerhalb von 15 Minuten und plant neu.
- **Heute geht nichts:** Heute › Tag freinehmen. Der Stoff wandert auf die anderen Tage.
- **Es wird eng:** Heute zeigt, was fehlt, und rechnet Lösungen vor. Ein Tipp übernimmt sie.
- **Ein Block liegt komisch:** Lernplan › Block antippen › Warum?

## Wo was ist

| Bereich | Wofür |
|---|---|
| Heute | Briefing, Tagesablauf, nächster Block, Abendcheck |
| Lernen | Fächer mit Fortschritt, Lernplan (Blöcke ziehen zum Verschieben), Karteikarten, Altklausuren. Offene Übungsblätter mit Abgabe plant Orbit selbst ein: eine Woche vor der Abgabe, verteilt bis zum Vortag, mit deinem Aufwand pro Blatt (am Blatt oder im Schein-Ziel des Fachs, sonst drei Stunden). Gibst du das Blatt ab, verschwinden die Blöcke wieder. |
| Zeit | Timer, Statistiken, Wochenziele |
| Aufgaben | Alles mit Frist, auf Wunsch mit Notion abgeglichen |
| Freunde | Status teilen, Mensa oder Lernen ausmachen, Gruppen wie das PSE-Team |
| Menü | Übungsblätter und Schein, Noten und ECTS, Bib-Platz, Mensa, Wetter, Gewohnheiten |

Profil (Bild, Name, Passwort) und Einstellungen findest du im Menü, am Laptop links unten. Am Laptop sucht **Strg K** überall, **?** zeigt alle Tastenkürzel.

## Verbindungen

Alle sind freiwillig und stehen unter **Einstellungen › Verbindungen**:

- **Google Kalender:** Orbit liest deine Termine und trägt die Lernblöcke in einen eigenen Kalender „Orbit Lernen“ ein. Zugesagte Treffen mit Freunden landen dort auch, mit Ort und Namen, und folgen, wenn ein Treffen verschoben oder abgesagt wird. Jedes Konto trägt nur in sein eigenes Google ein. Abschalten unter **Einstellungen › Verbindungen › Treffen in Google Kalender eintragen**.
- **Notion:** Aufgaben, Übungsblätter mit Punkten und Schein-Ziel und Notizen.
- **ILIAS** (über PFERD): neue Folien, Übungsblätter und Altklausuren je Fach mit Mitteilung, Blätter mit Abgabetermin, Suche im PDF-Text und Status samt „Jetzt prüfen“.
- **Campus Management des KIT** (**Einstellungen › Campus Management**): Du erzeugst im Portal einen „Internetkalender (WebCal)“ und fügst den Link ein. Orbit zeigt die Termine, meldet neue oder verschobene Prüfungstermine und schlägt vor, sie bei den Klausuren zu übernehmen. Noten und Module kommen aus dem Notenspiegel, den du einfügst; Orbit zeigt vorher eine Vorschau. Orbit fragt nie nach deinem KIT-Passwort. Alles Weitere in [docs/CAS.md](docs/CAS.md).

**Einstellungen › Einrichtung** zeigt, was schon läuft und was noch fehlt.

## Mensa und Treffen

Auf der Mensa-Seite trägst du mit „Gegessen“ ein, was du gegessen hast (oder etwas ganz anderes). Orbit schlägt dann nicht vor, was du gestern gegessen hast, und mag, was du oft isst. Bei einem Mensa-Treffen mit Freunden schlägst du eine Linie vor, die anderen tippen auf „dafür“, und sobald alle Zugesagten dieselbe Linie wollen, steht dort „Einig“ und alle bekommen eine Mitteilung.

## KI (optional, nur auf Wunsch)

Unter **Mehr → KI** trägt jedes Konto seinen eigenen Anthropic-Schlüssel ein. Er liegt nur in der Datenbank dieses Kontos, wird nie wieder angezeigt und steht nicht in der Sicherung zum Herunterladen. Ohne Schlüssel bleibt die KI unsichtbar. Jede Funktion lässt sich einzeln ausschalten, alle Aufrufe sind kurz (kleines Modell, knappe Antworten), und der Verbrauch steht auf der Seite.

- **Aufgabe in kleine Schritte teilen:** Knopf in der Aufgabe. Du siehst und änderst die Schritte, erst dann werden sie als Aufgaben angelegt.
- **Karten aus Folien:** Bei **Karteikarten → + Karten → Aus Folien (KI)** wählst du eine PDF aus dem ILIAS-Ordner (PFERD, die neuesten zuerst) und die Seiten (höchstens 15 pro Vorschlag), oder fügst Text ein. Du wählst die Karten vor dem Anlegen aus.
- **Briefing:** Morgen- und Abendbriefing werden einmal am Tag in frischen Worten geschrieben, mit wechselnder Stimmung und ab und zu einem trockenen Witz. Alle Zahlen und Uhrzeiten müssen erhalten bleiben, sonst bleibt der Originaltext.

## Bib-Platz automatisch buchen (optional)

Jedes Konto kann mit der eigenen anny-Anmeldung direkt in Orbit buchen lassen, ohne Skript und ohne Cron. Orbit sieht morgens um 6:02 und abends ab 20:01 nach den offenen Bib-Zeiten (Wochentage, Zeiten und Wunschplätze stellst du unter **Bib-Platz → Einstellungen** ein) und bucht sie. Pro Tag fragt Orbit „Buchen?“ (Ja oder Nein). Tage, bei denen du Nein sagst, bucht Orbit nie; ohne Antwort bucht es.

1. In den Bib-Einstellungen „Bib-Platz nutzen“ und „Automatisch buchen“ einschalten und die Wunschplätze eintragen.
2. Unter **Anmeldung bei anny** den Link der Buchungsseite deines Lesesaals eintragen.
3. Am Computer in einem **privaten Browserfenster** bei anny mit dem KIT-Konto anmelden. Mit F12 unter Anwendung (Firefox: Speicher) → Cookies → anny.eu den Wert von `anny_shop_refresh_token` kopieren, in Orbit einfügen und speichern. Das Fenster danach schließen, ohne dich bei anny abzumelden. Mehr braucht es nicht, auch kein Skript. Am Handy geht das nicht.
4. Mit **Jetzt nachsehen und buchen** kannst du es gleich ausprobieren.

Für Entwickler gibt es als zweiten Weg das Skript: im Ordner `scripts/bib-buchen` `npm install`, dann `node bib-buchen.mjs --anmelden --annyurl "<Link der Buchungsseite>"`. Die entstehende `sitzung.json` lädst du in Orbit hoch.

Die Datei enthält nur anny-Zugangsschlüssel, nie dein KIT-Passwort. Orbit legt sie in der Datenbank deines Kontos ab, zeigt sie nie wieder an und nimmt sie nicht in die Sicherung zum Herunterladen auf. Wer Zugriff auf den Server hat, kann damit aber in deinem Namen buchen. Läuft die Anmeldung ab (Push „Bib-Platz nicht gebucht“), melde dich auf dem Rechner neu an und lade die Datei erneut hoch. Hat ein Konto die Anmeldung in Orbit hinterlegt, tut das Skript `bib-buchen.mjs` nichts mehr; den Cron-Job dafür kannst du abschalten.

### Deine Buchungen bei anny sehen und stornieren

Ist die Anmeldung hinterlegt, zeigt die Bib-Seite oben einen Überblick: die nächste Buchung groß, den Check-in-Hinweis (bis 15 Minuten nach Beginn am Terminal, kurz vor Beginn rot), was heute noch offen ist, ob das automatische Buchen läuft und wie lange die Anmeldung gilt. Darunter stehen **Deine Buchungen bei anny** mit Platz, Raum, Dauer, Status, Buchungsnummer, Check-in-Code (als QR-Code) und dem Hinweis, ob Orbit sie selbst gebucht hat oder sie bei anny (von Hand oder per Skript) entstanden sind. Vergangene Buchungen der letzten 60 Tage, auch stornierte und verfallene, sind eingeklappt. Orbit liest nur, was anny über die Schnittstelle herausgibt: eine Auslastung oder freie Plätze gehören nicht dazu, und die Buchungsseite bei anny gibt es nur für den Lesesaal, nicht für die einzelne Buchung.

**Stornieren** geht mit dem Knopf an der Buchung, nach einer Rückfrage („Platz A2.186 am Mo 21.12., 9:45–14:00 wirklich stornieren? Das lässt sich nicht rückgängig machen.“). Orbit sieht vorher bei anny nach, dass es genau diese Buchung noch gibt, storniert über die dokumentierte Schnittstelle, führt den Tag danach wieder als offen und setzt ihn auf „Nein“, damit der nächste Lauf ihn nicht sofort neu bucht. „Doch buchen“ bei dem Tag nimmt das zurück. Schon eingecheckte Buchungen und vorbeigegangene lassen sich nicht stornieren.

## Für Freunde

Wer den Server betreibt, legt unter **Einstellungen › Konten für Freunde** Konten an. Jedes Konto hat eigene Fächer und einen eigenen Plan. Freunde sehen voneinander nur Name, Profilbild, Status und gemeinsame Treffen.

## Server und Updates

- Einrichten: [docs/EINRICHTUNG.md](docs/EINRICHTUNG.md), kostenlos in der Cloud: [docs/ONLINE.md](docs/ONLINE.md)
- Update auf dem Server: `./scripts/update.sh` (sichert die Datenbank, holt per `git pull` den neuesten Code und baut neu)
- Code, Tests und Demo: [docs/ENTWICKELN.md](docs/ENTWICKELN.md)
