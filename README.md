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
| Lernen | Fächer mit Fortschritt, Lernplan (Blöcke ziehen zum Verschieben), Karteikarten, Altklausuren |
| Zeit | Timer, Statistiken, Wochenziele |
| Aufgaben | Alles mit Frist, auf Wunsch mit Notion abgeglichen |
| Freunde | Status teilen, Mensa oder Lernen ausmachen, Gruppen wie das PSE-Team |
| Menü | Übungsblätter und Schein, Noten und ECTS, Bib-Platz, Mensa, Wetter, Gewohnheiten |

Profil (Bild, Name, Passwort) und Einstellungen findest du im Menü, am Laptop links unten. Am Laptop sucht **Strg K** überall, **?** zeigt alle Tastenkürzel.

## Verbindungen

Alle sind freiwillig und stehen unter **Einstellungen › Verbindungen**:

- **Google Kalender:** Orbit liest deine Termine und trägt die Lernblöcke in einen eigenen Kalender „Orbit Lernen“ ein.
- **Notion:** Aufgaben, Übungsblätter mit Punkten und Schein-Ziel und Notizen.
- **ILIAS** (über PFERD): neue Folien und Altklausuren.

**Einstellungen › Einrichtung** zeigt, was schon läuft und was noch fehlt.

## KI (optional, nur auf Wunsch)

Unter **Mehr → KI** trägt jedes Konto seinen eigenen Anthropic-Schlüssel ein. Er liegt nur in der Datenbank dieses Kontos, wird nie wieder angezeigt und steht nicht in der Sicherung zum Herunterladen. Ohne Schlüssel bleibt die KI unsichtbar. Jede Funktion lässt sich einzeln ausschalten, alle Aufrufe sind kurz (kleines Modell, knappe Antworten), und der Verbrauch steht auf der Seite.

- **Aufgabe in kleine Schritte teilen:** Knopf in der Aufgabe. Du siehst und änderst die Schritte, erst dann werden sie als Aufgaben angelegt.
- **Karten aus Folien:** Bei **Karteikarten → + Karten → Aus Folien (KI)** wählst du eine PDF aus dem ILIAS-Ordner (PFERD, die neuesten zuerst) und die Seiten (höchstens 15 pro Vorschlag), oder fügst Text ein. Du wählst die Karten vor dem Anlegen aus.
- **Briefing:** Morgen- und Abendbriefing werden einmal am Tag in frischen Worten geschrieben, mit wechselnder Stimmung und ab und zu einem trockenen Witz. Alle Zahlen und Uhrzeiten müssen erhalten bleiben, sonst bleibt der Originaltext.

## Für Freunde

Wer den Server betreibt, legt unter **Einstellungen › Konten für Freunde** Konten an. Jedes Konto hat eigene Fächer und einen eigenen Plan. Freunde sehen voneinander nur Name, Profilbild, Status und gemeinsame Treffen.

## Server und Updates

- Einrichten: [docs/EINRICHTUNG.md](docs/EINRICHTUNG.md), kostenlos in der Cloud: [docs/ONLINE.md](docs/ONLINE.md)
- Update auf dem Server: `git pull && ./scripts/update.sh` (sichert vorher die Datenbank)
- Code, Tests und Demo: [docs/ENTWICKELN.md](docs/ENTWICKELN.md)
