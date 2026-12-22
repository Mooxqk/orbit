# Orbit und das Campus Management des KIT (CAS)

Stand: 22.12.2026. Ergebnis der Recherche, die Entscheidung und was in Orbit gebaut ist. Was ich nicht belegen konnte, steht jeweils dabei. Das Portal ist nur nach Anmeldung zu sehen: Die Seiten hinter dem Login habe ich nie geöffnet, alles dazu stammt aus öffentlichen Hilfeseiten des KIT.

## Kurz gesagt

- **Es gibt keine offizielle Schnittstelle (API)** für Studierende. Gefunden habe ich keine, weder in der Hilfe des Portals noch beim SCC.
- **Es gibt einen offiziellen Weg ohne Passwort: den „Internetkalender (WebCal)“** im Portal. Er liefert einen geheimen Link, den man selbst erzeugt. Orbit liest ihn: Stundenplan und, wenn die Prüfung in den Favoriten liegt, auch Prüfungstermine.
- **Noten und Module gibt es nur über den Notenspiegel.** Den fügt man als Text in Orbit ein, Orbit liest ihn, zeigt eine Vorschau und übernimmt erst nach Bestätigung.
- **Automatisches Abholen von Noten oder Anmeldefristen mit einer Anmeldung im Namen des Nutzers baut Orbit nicht.** Gründe unten.

## Wege im Vergleich

| Weg | Geht? | Risiko | Entscheidung |
|---|---|---|---|
| Offizielle Schnittstelle | Nicht gefunden | – | Gibt es nicht, nichts zu bauen |
| **Internetkalender (WebCal)** | Ja, Funktion des Portals | Gering: Link ist wie ein Passwort für den Kalender, lässt sich im Portal wieder abschalten | **Gebaut** |
| **Notenspiegel als Text einfügen** | Ja, Nutzer kopiert selbst | Gering: Orbit liest nur, was der Nutzer einfügt | **Gebaut** |
| Notenauszug als PDF hochladen | Möglich | Gering, aber braucht eine PDF-Bibliothek und ein Layout, das ich nicht kenne | Nicht gebaut (Text einfügen reicht, siehe unten) |
| Sitzungscookie einfügen (wie bei anny) | Technisch wohl | **Hoch**, siehe unten | **Nicht gebaut** |
| Mit KIT-Konto anmelden (Benutzername und Passwort) | Scheitert an Zwei-Faktor | **Hoch** | **Nicht gebaut** |
| Browser auf dem Server steuern | Server zu klein, kein Browser | Hoch | **Nicht gebaut** |
| Fertige Open-Source-Werkzeuge | Keines für das KIT gefunden | – | Nichts zu übernehmen |

### Warum kein Cookie und keine Anmeldung

1. **Die Nutzungsordnung verbietet es.** Die „Ordnung über die Benutzung der Informationsverarbeitungs- und Kommunikationsinfrastruktur“ des KIT (Amtliche Bekanntmachung Nr. 36 vom 15.10.2013, § 5 Abs. 2) sagt: „Dem Nutzer ist es untersagt, Nutzungsberechtigungen weiterzugeben“, und der Nutzer muss dafür sorgen, dass niemand sonst Kenntnis von Passwort, PIN oder ähnlichen Authentifizierungsschlüsseln erhält. Ob ein Sitzungscookie im Sinn der Ordnung ein „Authentifizierungsschlüssel“ ist, kann ich nicht rechtsverbindlich sagen. Es berechtigt aber genauso zu allem, was im Portal geht (Prüfungen an- und abmelden, Anträge, Exmatrikulation). Das wäre ein Risiko, das Orbit nicht eingehen soll. Die Fassung von 2013 ist die, die ich gefunden habe; ob es eine neuere gibt, habe ich nicht geprüft.
2. **Die Anmeldung läuft über Shibboleth (idp.scc.kit.edu) mit optionalem zweitem Faktor** (Authenticator-App oder Passkey). Eine Anmeldung durch Orbit müsste den zweiten Faktor umgehen oder abgreifen. Das tut Orbit nicht.
3. **Ein Cookie hält nur kurz** und der Nutzer müsste es alle paar Stunden oder Tage neu einfügen. Bei anny geht das, weil dessen Erneuerungsschlüssel lange lebt. Für das Portal des KIT gibt es dafür keinen Beleg.
4. **Nutzungsbedingungen für automatisierten Zugriff** auf das Portal habe ich nicht gefunden (kein Hinweis auf Roboter oder Scraping, aber auch keine Erlaubnis). „Nicht verboten“ ist hier nicht „erlaubt“. Der WebCal-Link ist dagegen das vom Portal selbst vorgesehene Mittel, Termine in eine fremde Anwendung zu holen.

## Was das Portal bietet (belegt)

Aus den öffentlichen Hilfeseiten (siehe Quellen):

- **Menü „Veranstaltungen“:** Vorlesungsverzeichnis, Favoriten und Terminliste, **Stundenplan und Kalender**, **Internetkalender (WebCal)**. Die Hilfe sagt: „Geben Sie Ihre Termine über die Funktion Internetkalender (WebCal) frei. Klicken Sie dazu auf ‚Aktivieren‘ und kopieren Sie dann die angezeigte Adresse (URL).“ Die Adresse trägt man in ein Kalenderprogramm als abonnierten Kalender ein.
- **Prüfungstermine im Kalender:** Die Hilfe sagt, man könne eine Prüfung wie eine Veranstaltung zu den Favoriten hinzufügen und, wenn sie Termine hat, diese zum Stundenplan oder Kalender hinzufügen. Beim Anmelden zur Prüfung lässt sich das automatisch einstellen. **Unbestätigt:** ob diese Termine im WebCal-Link stehen und wie sie heißen. Orbit erkennt Prüfungen am Titel („Klausur“, „Prüfung“, „Exam“ …) und zeigt dir an, was es gelesen hat.
- **Menü „Bescheinigungen“:** Studienbescheinigungen, **Notenspiegel**, Studienverlauf. Ein Rundschreiben des Studierendenservice (Mai 2025) nennt den „Download von Notenauszügen“ als Selbstbedienungsfunktion. **Unbestätigt:** wie der Notenspiegel aussieht (Spalten, Reihenfolge, PDF oder Seite). Die Hilfe sagt nur: vorläufige Noten stehen in Klammern und zählen noch nicht.
- **Menü „Prüfungen“:** Prüfungsanmeldung und -abmeldung, angemeldete und abgemeldete Prüfungen. Die Hilfe sagt, dort sehe man, ob und bis wann man sich wieder abmelden kann. Allgemeine Fristen habe ich nicht gefunden, sie hängen von Fakultät und Prüfung ab. Darum bleiben Anmelde- und Abmeldefrist in Orbit Felder an der Klausur, die man selbst einträgt (siehe `docs/PLANUNG.md`).
- **Menü „Persönliche Daten“ hat den Punkt „Benachrichtigungen“.** **Unbestätigt:** was dort einstellbar ist und ob das KIT über neue Noten selbst informiert. Bescheide kündigt das KIT laut Rundschreiben per E-Mail an die KIT-Adresse an.
- **Zwei Systeme:** Das KIT führt Prüfungen teils in HIS-POS (alt), teils in CAS Campus (neu), je nach Studiengang. Orbit kennt den Unterschied nicht und braucht ihn nicht.

## Was in Orbit gebaut ist

Seite **Mehr › Campus Management** (`/mehr/campus`), auch vom Knopf „Aus dem Campus“ auf der Noten-Seite erreichbar. Jedes Konto hat seine eigene Verbindung in seiner eigenen Datenbank, auch Freundes-Konten.

### 1. Campus-Kalender (WebCal)

- **Einrichten:** Link aus dem Portal einfügen. Orbit ruft ihn sofort einmal ab und speichert ihn nur, wenn dort wirklich ein Kalender liegt. Erlaubt sind nur Links auf `campus.studium.kit.edu` (https), damit der Server nie eine fremde Adresse abruft; Weiterleitungen folgt Orbit nicht (eine Weiterleitung zur Anmeldung heißt: Link ungültig).
- **Abruf:** dreimal täglich (8:23, 13:23, 18:23 Uhr) und auf Knopfdruck (höchstens einmal pro Minute). Orbit meldet sich mit „Orbit/1 (persoenlicher Kalenderabruf)“.
- **Mitteilung (Push):** bei neuen, verschobenen, in den Ort geänderten oder entfallenen **Prüfungsterminen** in der Zukunft. Der erste Abruf nach dem Verbinden meldet nichts. In den Ruhezeiten wartet die Mitteilung bis zum nächsten Abruf. Ist der Link ungültig geworden, kommt einmal eine Mitteilung und der Abruf ruht, bis ein neuer Link eingefügt ist.
- **Vorschläge statt Automatik:** Passt ein Prüfungstermin aus dem Kalender zu einem Fach (Name oder Kürzel steht im Titel) und weicht die Klausur in Orbit ab, schlägt Orbit vor, den Termin zu übernehmen („Termin übernehmen“, ändert die vorhandene Klausur, legt keine zweite an) oder, wenn es keine Klausur gibt, eine anzulegen. Optional mit dem Haken „Ich bin angemeldet“. Ablehnen merkt sich den Termin. Orbit ändert von sich aus nichts.
- **Anzeige:** kommende Prüfungen und die Termine der nächsten 14 Tage.
- **Nicht gebaut:** Vorlesungstermine als belegte Zeit im Lernplan. Wer Vorlesungen schon in Google Kalender hat, bekäme sie doppelt. Das wäre ein eigener Auftrag.
- **Serien:** täglich oder wöchentlich (mit Wochentagen, Anzahl, Ende, Ausnahmen) werden aufgelöst; Änderungen einzelner Serientermine werden nicht berücksichtigt.

### 2. Notenspiegel einfügen

- Text aus dem Portal kopieren (Tabelle oder ganze Seite), einfügen, **Vorschau**, Zeilen wählen, **übernehmen**.
- Der Parser nimmt eine Kopfzeile (Spalten wie Kennung, Bezeichnung, Semester, LP, Note, Status), wenn es eine gibt, und liest sonst Kennung (`M-…`, `T-…`), Semester, LP, Note und Status aus dem Text der Zeile. Was er nicht sicher erkennt, ist **nicht vorgewählt** und steht als „nicht sicher erkannt“ da.
- **Noten in Klammern** gelten als vorläufig: keine Note, Status „offen“.
- **Module und Teilleistungen:** stehen beide im Auszug, zählt Orbit nur die Module (`M-…`), damit die LP nicht doppelt zählen. Per Schalter lässt sich auf Teilleistungen umstellen.
- **Keine Doppel-Einträge:** Orbit merkt sich pro Kennung das zugehörige Modul. Ein erneuter Import ändert nichts, was schon stimmt. Ein von Hand angelegtes Modul mit gleichem Titel wird erkannt und aktualisiert (zum Beispiel wird aus „offen“ mit der neuen Note „bestanden“). Ein „offen“ im Auszug überschreibt nie ein Modul, das in Orbit schon bestanden ist. Der Titel in Orbit bleibt, wie du ihn genannt hast.
- Vorschau ändert nichts. Orbit liest den Text beim Übernehmen noch einmal und vertraut keiner Vorschau aus dem Browser.
- **Mitteilung zu neuen Noten per Push gibt es nicht**, weil Orbit Noten nicht von selbst bekommt. Nach dem Übernehmen zeigt Orbit, welche Noten neu oder geändert sind.

### Zugangsdaten und Datenschutz

- Der Kalender-Link liegt in der Datenbank des Kontos (`cas.webcal`) und wird **nie in einer Antwort zurückgegeben**: Die Oberfläche kennt nur „verbunden“ und „zuletzt abgerufen“. Er steht in keinem Fehlertext und in keinem Protokoll. Er fehlt in der Datei, die man unter „Sicherung“ herunterlädt (wie der KI-Schlüssel und die anny-Anmeldung). Die Nachtsicherung im Datenordner enthält ihn, wie die ganze Datenbank.
- **„Verbunden bis …“** gibt es nicht, weil der Link kein bekanntes Ablaufdatum hat. Orbit zeigt stattdessen, wann zuletzt abgerufen wurde, und sagt Bescheid, wenn der Link nicht mehr geht.
- **Abschalten:** Schalter „Automatisch abrufen“ (der Link bleibt gespeichert, der Knopf „Jetzt abrufen“ geht weiter). **Trennen:** löscht Link, gelesene Termine und Merker. Übernommene Module und Klausuren bleiben. Wer will, dass der Link gar nicht mehr funktioniert, schaltet den Internetkalender im Portal ab.
- Orbit sendet nichts ans KIT außer dem einen Abruf des Links.

## Was du selbst tun musst

1. Im Portal anmelden (campus.studium.kit.edu), **Veranstaltungen › Internetkalender (WebCal) › Aktivieren**, Adresse kopieren, in Orbit einfügen. Die Menünamen stammen aus der Hilfe des Portals, sie können sich ändern.
2. Prüfungen im Portal zu den **Favoriten** hinzufügen, damit sie im Kalender stehen.
3. Für Noten: **Bescheinigungen › Notenspiegel** öffnen, Tabelle kopieren, in Orbit einfügen, Vorschau prüfen. Das geht nach jeder Prüfungsphase.
4. **Fristen** zur An- und Abmeldung weiter selbst bei der Klausur eintragen (Orbit erinnert dann 7 Tage und 1 Tag vorher).
5. **Server aktualisieren** (neue Migration 17, Tabelle `cas_links`): `cd ~/orbit-git && git pull && docker compose up -d --build` oder `scripts/update.sh`.

## Offen und nicht belegt

- **Genauer Inhalt des WebCal-Kalenders** (Titel der Prüfungen, ob Raum und Ende dabei sind, ob Termine stabile UIDs haben). Der Parser ist gegen erfundene Beispiele im Standardformat (RFC 5545) getestet. Zeigt der echte Kalender etwas anderes, sieht Max es auf der Seite und kann ein anonymisiertes Beispiel schicken.
- **Layout des Notenspiegels** (Spalten, Semester-Schreibweise). Gleiches Vorgehen: Vorschau zeigt, was erkannt wurde.
- **Ob das Portal selbst über neue Noten benachrichtigt** (Menü „Persönliche Daten › Benachrichtigungen“): im Portal nachsehen und einschalten, falls es das gibt.
- **Aktuelle Fassung der Benutzungsordnung** (siehe oben).
- **PDF-Import** des Notenauszugs: erst sinnvoll, wenn ein echtes Beispiel vorliegt.
- **Anmelde- und Abmeldefristen aus dem Portal lesen** (Seite „Angemeldete Prüfungen“ zeigt, bis wann man sich abmelden kann): ginge wie der Notenspiegel mit eingefügtem Text, aber ohne echtes Beispiel würde ich das Layout nur raten.

## Quellen

- Campus-Management-Portal, Startseite und Sitemap (Menüs „Stundenplan und Kalender“, „Internetkalender (WebCal)“, „Notenspiegel“, „Benachrichtigungen“): <https://campus.studium.kit.edu/> und <https://campus.studium.kit.edu/sitemap.php>
- Hilfe (FAQ) des Portals: Anmeldung über Shibboleth, Zwei-Faktor, Internetkalender, Prüfungen im Kalender, Anmeldung und Abmeldung, vorläufige Noten in Klammern: <https://campus.studium.kit.edu/faq.php> (englische Übersetzung: <https://campus.studium.kit.edu/english/faq.php>)
- Rundschreiben des Studierendenservice 2025 (Notenauszüge als Selbstbedienung, Bescheidpostfach mit E-Mail-Hinweis): <https://campus.studium.kit.edu/downloads/Rundschreiben-Studierendenservice-Neue-Serviceangebote-2025.pdf>
- Basisinformationen CAS Campus (Studium und Lehre): <https://www.sle.kit.edu/downloads/Sonstige/Basisinformationen_CAS_Campus.pdf>
- Benutzungsordnung der IuK-Infrastruktur des KIT, § 5: <https://www.sle.kit.edu/downloads/AmtlicheBekanntmachungen/2013_AB_036.pdf>
- Zwei-Faktor und Passkey beim KIT-Konto: <https://my.scc.kit.edu> (Selbstbedienungsportal des SCC, Beschreibung in der FAQ oben); KIT-Account: <https://www.scc.kit.edu/en/services/kit-account.php>
- Gesucht und **nichts gefunden:** eine offizielle Schnittstelle für Studierende, einen Open-Source-Leser für das KIT-Portal (es gibt Werkzeuge für andere Hochschulen wie TUCaN, Dualis und QIS, die hier nicht passen), Nutzungsbedingungen zu automatisiertem Zugriff auf das Portal.

## Technik (für die, die am Code arbeiten)

| Datei | Inhalt |
|---|---|
| `server/src/services/cas-ics.ts` | iCalendar lesen (Zeitzonen, Serien, abgesagte Termine), Prüfungen am Titel erkennen |
| `server/src/services/cas-notes.ts` | Notenspiegel-Text in Zeilen mit Kennung, Semester, LP, Note, Status |
| `server/src/services/cas.ts` | Verbinden, Abruf, Änderungen und Push, Vorschläge, Import mit Vorschau |
| `server/src/routes/cas.ts` | Routen unter `/api/studies/cas…`, gehängt in `studies.ts` (hinter der Anmeldeprüfung) |
| `web/src/pages/settings/Cas.tsx` | Einrichtungsseite mit Anleitung |
| `server/src/db.ts` | Migration 17: Tabelle `cas_links` (Kennung → Modul) |
| Tests | `server/test/cas-ics.test.ts`, `cas-notes.test.ts`, `cas.test.ts` mit erfundenen Beispielen und gestelltem Netz (kein Zugriff auf das echte Portal) |

Einstellungen in der Datenbank des Kontos: `cas.webcal` (Link), `cas.enabled`, `cas.state`, `cas.pending`, `cas.dismissed`; Zwischenspeicher `cas.events` in der Tabelle `cache`.
