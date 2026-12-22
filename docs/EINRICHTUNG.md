# Orbit einrichten

Diese Anleitung bringt Orbit auf deinen Raspberry Pi, macht es per HTTPS von überall erreichbar und installiert es als App auf iPhone, iPad und Windows-Laptop. Rechne mit etwa einer Stunde, das meiste davon ist einmaliges Klicken in Cloudflare und Google.

**Ohne Pi:** Orbit kann auch kostenlos auf einem Server von Azure for Students laufen, ohne Domain und ohne Cloudflare. Anleitung: [ONLINE.md](ONLINE.md).

## Was du brauchst

- Raspberry Pi 4 oder 5 mit **64-Bit** Raspberry Pi OS (Bookworm oder neuer), am Strom und im Heimnetz.
- Eine Domain bei Cloudflare (etwa 10 € im Jahr, z. B. `deinname.de`). Ohne eigene Domain geht es auch mit Tailscale Funnel, siehe Abschnitt 3b.
- Ein Google-Konto (das mit deinem Kalender).
- Optional für ILIAS: dein KIT-Konto für PFERD.

## 1. Docker auf dem Pi installieren

Per SSH auf dem Pi:

```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# einmal ab- und wieder anmelden, dann prüfen:
docker run --rm hello-world
```

## 2. Orbit auf den Pi kopieren

Den Ordner `orbit` (diesen Code) auf den Pi bringen, z. B. vom Laptop aus:

```sh
scp -r orbit pi@raspberrypi.local:~/
```

Dann auf dem Pi, am einfachsten mit dem Einrichtungsskript:

```sh
cd ~/orbit
./scripts/einrichten.sh
```

Es prüft Docker, legt die Ordner an, fragt Name, Passwort (oder erzeugt eins), Adresse und die optionalen Zugänge ab, schreibt die `.env` (nur für dich lesbar), startet Orbit und zeigt am Ende, was noch fehlt. Leer lassen geht überall, du kannst das Skript nach jedem weiteren Schritt dieser Anleitung einfach noch einmal starten. Vorhandene Werte bleiben als Vorschlag stehen.

Lieber von Hand:

```sh
cd ~/orbit
mkdir -p data ilias pferd-status   # wichtig: vor dem ersten Start anlegen, damit die Ordner dir gehören
cp .env.example .env
nano .env                    # ORBIT_PASSWORD setzen, Rest folgt in den nächsten Schritten
```

## 3. Von außen erreichbar machen (Cloudflare Tunnel)

Der Tunnel gibt Orbit eine HTTPS-Adresse, ohne dass du am Router Ports freigeben musst. HTTPS ist Pflicht, sonst gibt es auf dem iPhone keine Mitteilungen.

1. Domain bei Cloudflare hinzufügen (falls noch nicht geschehen) und die Nameserver beim Domain-Anbieter auf Cloudflare umstellen.
2. Im Cloudflare-Dashboard: **Networking → Tunnels → Create a tunnel**. Name z. B. `orbit-pi`.
3. Bei der Installationsanleitung **Docker** wählen. Im angezeigten Befehl steht `--token eyJ...`. Diesen langen Wert (ohne `--token`) in die `.env` als `CLOUDFLARE_TUNNEL_TOKEN=` eintragen. Den Befehl selbst musst du nicht ausführen, das übernimmt `docker compose`.
4. Im Tunnel unter **Routes → Add route → Published application**:
   - Subdomain: `orbit`, Domain: deine Domain
   - Service URL: `http://orbit:8080`
5. In der `.env`: `ORBIT_PUBLIC_URL=https://orbit.deinedomain.de`

### 3b. Alternative ohne Domain: Tailscale Funnel

Tailscale ist kostenlos und gibt dir eine Adresse wie `https://raspberrypi.tail1234.ts.net`. Tailscale auf dem Pi installieren, dann `sudo tailscale funnel --bg 8080`. Diese Adresse als `ORBIT_PUBLIC_URL` eintragen und in der `.env` bei `COMPOSE_PROFILES` das Wort `tunnel` entfernen, damit der Cloudflare-Dienst nicht mitstartet.

## 4. Google Calendar verbinden

Orbit liest deine Termine (damit der Lernplan nicht mit Vorlesungen kollidiert) und schreibt Lernblöcke in einen eigenen Kalender „Orbit Lernen“. Dafür brauchst du einen eigenen, kostenlosen Google-Zugang:

1. [Google Cloud Console](https://console.cloud.google.com/) öffnen, oben **Neues Projekt** → Name `Orbit`.
2. **APIs & Dienste → Bibliothek** → „Google Calendar API“ suchen → **Aktivieren**.
3. **Google Auth Platform** (früher „OAuth-Zustimmungsbildschirm“):
   - **Branding**: App-Name `Orbit`, deine E-Mail als Support-Adresse.
   - **Zielgruppe (Audience)**: Extern. Dich selbst als Testnutzer eintragen. Danach **App veröffentlichen**, sodass der Status „In Produktion“ ist. Im Testmodus läuft die Anmeldung nach 7 Tagen ab.
   - **Clients → Client erstellen**: Typ **Webanwendung**, Name `Orbit`. Unter **Autorisierte Weiterleitungs-URIs**: `https://orbit.deinedomain.de/api/google/callback`
4. Client-ID und Clientschlüssel in die `.env` als `GOOGLE_CLIENT_ID` und `GOOGLE_CLIENT_SECRET` eintragen.

Beim Verbinden zeigt Google „Google hat diese App nicht überprüft“. Das ist bei einer eigenen App normal: **Erweitert → Zu Orbit wechseln** wählen. Falls Orbit nach ein paar Tagen meldet, dass der Google-Zugriff abgelaufen ist, war die App noch im Testmodus. Dann veröffentlichen, ein paar Stunden warten und neu verbinden.

**Ohne Google oder zusätzlich:** Unter **Mehr → Verbindungen → Kalender-Abo** erzeugt Orbit einen geheimen Link. Auf dem iPhone „Im Kalender abonnieren“ antippen, dann erscheinen Lernblöcke, Klausuren und fällige Aufgaben im Apple-Kalender und in dessen Widgets. Orbit kennt deine Vorlesungen dann aber nicht, der Lernplan richtet sich nur nach deinen Lernregeln.

## 5. Starten

```sh
cd ~/orbit
docker compose up -d --build     # erster Build auf dem Pi dauert 5–10 Minuten
docker compose logs -f orbit     # sollte „läuft auf http://localhost:8080“ zeigen
```

Im Heimnetz ist Orbit jetzt unter `http://raspberrypi.local:8080` erreichbar, von überall unter deiner HTTPS-Adresse.

## 6. Als App installieren

**iPhone und iPad (Safari):**
1. Die HTTPS-Adresse in Safari öffnen und anmelden.
2. **Teilen → Zum Home-Bildschirm**. „Als Web-App öffnen“ eingeschaltet lassen → **Hinzufügen**.
3. Orbit ab jetzt vom Home-Bildschirm starten. Unter **Mehr → Mitteilungen → Aktivieren** die Mitteilungen erlauben und „Test senden“ tippen.

Mitteilungen funktionieren auf dem iPhone nur in der installierten App, nicht im normalen Safari-Tab.

**Windows (Edge oder Chrome):**
Adresse öffnen, anmelden, dann in der Adressleiste auf das Symbol **App installieren** klicken. Orbit läuft dann in einem eigenen Fenster und lässt sich an die Taskleiste anheften. Mitteilungen dort genauso unter Mehr → Mitteilungen aktivieren.

## 7. Erste Schritte in Orbit

Unter **Mehr → Einrichtung** siehst du jederzeit, was schon läuft und was noch fehlt. Solange Grundlagen fehlen, erinnert dich auch ein Hinweis auf der Startseite daran.

**Der schnelle Weg:** Beim ersten Öffnen steht auf **Heute** die Karte **In drei Schritten zum Lernplan**. Ein Tipp übernimmt für WT, TGI, OS und RO die typischen Themen (auf Wunsch mit Karteikarten-Startpaket), dann Google verbinden und **Vorschau ansehen** → **Übernehmen**. Die Schritte unten sind dasselbe ausführlich und mit allen Möglichkeiten.

1. **Mehr → Verbindungen → Mit Google verbinden.** Danach die Kalender wählen, die als belegt zählen sollen.
2. **Mehr → Fächer und Klausuren**: Fächer, ECTS und Klausurtermine sind schon eingetragen.
3. **Lernen → Fach → Themen hinzufügen**: Für TGI, WT, OS und RO (TI) steht oben eine **Vorlage** mit dem typischen Stoff und Aufwand. **Einfügen** übernimmt sie ins Feld, dort kannst du Zeilen ändern oder löschen. Themen, die du schon hast (auch aus Notion, z. B. „Kapitel_03_…“), lässt die Vorlage weg. Eigene Listen gehen genauso: eine Zeile pro Thema, Aufwand optional mit `| 2h` oder `(90)`. Ohne Themen plant Orbit mit dem pauschalen Aufwand der Klausur.
4. **Lernen → Lernplan → Vorschau berechnen**, prüfen, **Übernehmen**. Die Blöcke erscheinen im Kalender „Orbit Lernen“. Orbit verteilt den Stoff gleichmäßig, sodass er eine Woche vor der Wiederholungsphase jeder Klausur durch ist (im Dezember und Januar also etwa ein Block am Tag, in der Klausurphase mehr). Lieber früh fertig? Unter **Lernregeln → Stoff verteilen → Möglichst früh**.
5. **Zeit → Wochenziele** setzen und loslegen: Timer starten, Blöcke abhaken, Aufgaben eintippen.
6. **Karteikarten** (optional): Beim Fach unter **Karteikarten → + Karten** gibt es für jedes Klausurfach ein **Startpaket** mit Grundbegriffen. Eigene Karten: eine pro Zeile, z. B. `Satz von Rice | Jede nicht-triviale Eigenschaft …`. Mit eingerichteter KI (siehe README, **Mehr → KI**) geht auch **Aus Folien (KI)**: Folien-PDF aus dem ILIAS-Ordner und Seiten wählen, die KI schlägt Karten vor, du wählst aus. Gelernt wird unter **Lernen → Karten**. Wie viele neue Karten pro Tag dazukommen, stellst du dort ein (Standard 20).
7. **PSE** ist als **Projektfach** angelegt (keine Klausur). Beim Fach stehen die Fristen aus deinem Notion: Product Vision und Kolloquium sind abgehakt, **Zwischenpräsentation** und **Projektabschluss** brauchen noch ein genaues Datum (antippen). Unter **Anpassen** trägst du ein, wann ihr angefangen habt und wie viele Stunden du vor Orbit schon investiert hast, dann stimmt der Vergleich mit dem Richtwert von 210 h. Rückt eine Frist näher (zwei Wochen vorher), steht darunter **Lernplan davor freiräumen**: Fristtag allein oder mit ein, zwei Tagen davor ohne Lernblöcke, der Stoff wandert auf die übrigen Tage.
8. **Klausurtermine**: Sobald Raum und erlaubte Hilfsmittel feststehen, beim Termin unter **Ort** und **Notizen** eintragen. Beides steht am Vorabend und am Klausurtag im Briefing.

Jede Nacht um 22:30 Uhr markiert Orbit verpasste Blöcke und verteilt den Rest neu (abschaltbar unter Lernregeln). Ab 20 Uhr steht deshalb auf **Heute** der **Abendcheck**: Blöcke, die du ohne Timer gemacht hast, dort kurz mit **Geschafft** oder **Teilweise** abhaken, sonst landen sie als verpasst noch einmal im Plan. Hakst du einen Block ab (oder läuft der Timer lang genug), rechnet Orbit die Zeit auf die Themen an. Ist ein Thema damit durch, wird es automatisch abgehakt und bekommt seine Wiederholungen. Falls nicht, nimm den Haken beim Fach wieder raus und erhöhe den Aufwand.

**In der Klausurphase** (ab 3 Wochen vor der WT-Klausur, also ab 27. Januar) erlaubt der Plan 4 statt 3 Blöcke am Tag, lässt den Klausurtag frei und plant Altklausuren ein, sobald der Stoff eines Fachs durch ist. Alles einstellbar unter **Lernen → Lernplan → Lernregeln → Klausurphase**. Nach einer Altklausur das Ergebnis eintragen (Haken am Block, nach dem Timer oder beim Fach unter **Altklausuren**), dann siehst du den Verlauf. Krank oder ein Familientag: auf **Heute** unter dem Tagesablauf **Tag freinehmen**, für spätere Tage unter **Lernen → Lernplan → Freie Tage** oder **Frei nehmen** neben dem Tag. Orbit verteilt den Stoff dann auf die übrigen Tage und sagt, falls nicht mehr alles vor die Klausur passt.

**Wenn es eng wird:** Passt für ein Fach nicht mehr aller Stoff vor die Klausur, steht auf **Heute** eine gelb markierte Karte („WT: 16,5 h passen nicht mehr“) mit Vorschlägen, die Orbit schon durchgerechnet hat, etwa einen freien Sonntag dazunehmen oder in der Klausurphase einen Block mehr am Tag. **Übernehmen** plant sofort neu. Zusätzliche Lerntage stehen unter **Lernplan → Freie Tage** und lassen sich dort mit dem X wieder freigeben, geänderte Regeln unter **Lernregeln**. Reicht auch alles zusammen nicht, bleiben nur Themen, die du schon kannst oder weglässt: beim Fach abhaken oder kürzer schätzen.

**Mittagspause und Wochenende:** Der Plan hält mittags 45 Minuten zwischen 11:30 und 14 Uhr frei, auch an Vorlesungstagen, und beginnt samstags erst um 10 Uhr. Beides unter **Lernregeln** (Mittagspause freihalten, Am Wochenende frühestens ab). Geänderte Lernregeln gelten sofort, Orbit plant beim Speichern neu.

**Timer vergessen:** Läuft ein Timer länger als 4 Stunden, steht in der Leiste „vergessen?“ und auf Heute eine Karte. Beim Stoppen trägst du ein, wann du wirklich aufgehört hast. In die Statistik zählen bis dahin höchstens 4 Stunden.

**Ein paar Tage weg:** Kommst du nach drei oder mehr Tagen zurück, begrüßt dich Heute mit dem, was liegen geblieben ist, und ob der Plan noch aufgeht. Nach zwei Tagen ohne Orbit pausieren die Abend-Mitteilungen, damit sich nichts stapelt; Morgenbriefing und Wochenrückblick kommen weiter.

## 8. ILIAS mit PFERD (optional)

[PFERD](https://github.com/Garmelon/PFERD) lädt deine ILIAS-Kurse in den Ordner `ilias/`. Orbit liest ihn ein und macht daraus:

- **Neu und geändert:** Unter **Mehr → ILIAS-Dateien** stehen neue Dateien je Kurs, ungelesen fett. Eine neue Folienversion zählt wieder als neu.
- **Art der Datei:** Orbit erkennt an Datei- und Ordnernamen Folien, Skripte, Übungsblätter, Lösungen, Klausuren und Tutoriumsmaterial (Filter oben auf der Seite). Links (`.url`) zeigt es, meldet sie aber nicht als neu.
- **Mitteilung:** Kommt etwas Neues zu einem Fach, schickt Orbit eine Mitteilung, z. B. „Neues Übungsblatt in OS“ oder gesammelt „Neu in ILIAS: OS: 1 Übungsblatt und 2 Foliensätze · TGI: 1 Klausur“. Ruhezeiten gelten. Beim Neuabgleich mit mehr als 40 Dateien auf einmal (erste Synchronisation, Sicherung eingespielt) gibt es keine Mitteilung.
- **Blätter von allein:** Aus einem neuen Übungsblatt legt Orbit ein Blatt unter **Übungsblätter** an: Fach aus dem Ordner, Nummer aus dem Namen („Blatt 5“), und wenn im PDF „Abgabe: 12.11.2026, 12:00 Uhr“ o. Ä. steht, auch der Abgabetermin (mit Hinweis in der Notiz, bitte prüfen). Gibt es das Blatt schon, bleibt es, nur ein fehlender Termin wird ergänzt. Dateien aus dem allerersten Abgleich (alte Semester) werden nicht nachträglich zu Blättern. Bei jeder Übungsblatt-Datei auf der ILIAS-Seite gibt es außerdem **+ Blatt** zum Anlegen von Hand.
- **Suche im Inhalt:** Orbit liest den Text der PDFs (bis 25 MB, im Hintergrund, ein paar Dateien alle drei Minuten) und findet Wörter daraus in der Suche (**Strg K**). Eingescannte Seiten ohne Text bleiben ohne Treffer.
- **Altklausuren und Lösungen:** PDFs mit „Klausur“ im Datei- oder Ordnernamen erscheinen beim Fach unter **Altklausuren → Im ILIAS-Ordner**, mit Link zur Lösung (siehe unten).
- **Status:** Oben auf der ILIAS-Seite steht, wann PFERD zuletzt lief, wie viele neue Dateien es gab, wann der nächste Lauf kommt, und bei Problemen eine Meldung auf Deutsch (z. B. „ILIAS lehnt die Anmeldung ab“, wenn das KIT-Passwort abgelaufen ist). Mit **Jetzt prüfen** startet PFERD sofort. Bei neuen Problemen schickt Orbit einmal eine Mitteilung.

### Einrichten

```sh
cd ~/orbit
cp pferd/pferd.example.cfg pferd/pferd.cfg
nano pferd/pferd.cfg          # Kurs-IDs eintragen (Zahl hinter ref_id= in der ILIAS-Adresse)
cp pferd/login.example.txt pferd/login.txt
nano pferd/login.txt          # KIT-Kürzel und Passwort
chmod 600 pferd/login.txt
mkdir -p pferd-status

# einmal von Hand testen:
docker compose --profile pferd run --rm pferd pferd --config /config/pferd.cfg
```

Dann dauerhaft: in der `.env` `COMPOSE_PROFILES=tunnel,pferd` setzen (oder `./scripts/einrichten.sh` erneut starten, es erkennt die PFERD-Dateien) und `docker compose up -d --build`. PFERD läuft dann alle 3 Stunden (`PFERD_INTERVAL_MINUTES`), nachts zwischen 1 und 6 Uhr nicht, und jedes Mal mit einer zufälligen Verzögerung von bis zu 10 Minuten, damit ILIAS nicht immer zur vollen Stunde belastet wird. Das Zeitfenster stellst du mit `PFERD_QUIET_FROM` und `PFERD_QUIET_TO` (volle Stunden) ein, die Verzögerung mit `PFERD_JITTER_MINUTES`.

**Update von einer älteren Version:** Der PFERD-Container hat ein neues Programm (`run.py`) und einen zusätzlichen Ordner `pferd-status/`, über den Orbit den Stand liest. Nach `git pull` also `mkdir -p pferd-status` und `docker compose up -d --build` (baut Orbit und PFERD neu). Die `pferd.cfg` läuft unverändert weiter. Die neuen Voreinstellungen aus `pferd.example.cfg` (siehe unten) musst du dort von Hand übernehmen, wenn du sie willst.

Das KIT-Passwort liegt dabei im Klartext auf dem Server. Halte ihn deshalb aktuell und nur mit SSH-Schlüssel erreichbar. Orbit selbst sieht `pferd/` nicht: in den Orbit-Container wird nur `ilias/` (nur lesen) und `pferd-status/` (Status und der Auftrag „Jetzt prüfen“) eingebunden. Die Dateien aus ILIAS liefert Orbit nur an angemeldete Nutzer aus, nie öffentlich. Falls dein KIT-Login einen zweiten Faktor verlangt, kann PFERD nicht unbeaufsichtigt laufen. Dann startest du den Abgleich bei Bedarf von Hand (Befehl oben mit `-it`) und gibst den Code ein.

**Wenn die Anmeldung abgelehnt wird:** PFERD pausiert dann, bis du `pferd/login.txt` änderst (oder „Jetzt prüfen“ drückst), und versucht es nicht alle drei Stunden mit dem falschen Passwort erneut. Sonst würde das KIT das Konto nach ein paar Fehlversuchen sperren.

### Wie Orbit die Ordner zuordnet

Die Ordnernamen (Abschnitte `[crawl:…]`) ordnet Orbit über das Suchmuster des Fachs zu, z. B. „Betriebssysteme|OS“. Das Muster lässt sich unter Mehr → Fächer ändern. Ordner ohne passendes Fach listet die ILIAS-Seite oben („Keinem Fach zugeordnet“). Für Mitteilungen und Blätter muss die Datei einem Fach gehören.

### Voreinstellungen in `pferd.example.cfg`

Alle Optionen stehen in der [PFERD-Dokumentation](https://github.com/Garmelon/PFERD/blob/master/CONFIG.md). Die Vorlage setzt für jeden Kurs:

| Option | Wert | Wirkung |
|---|---|---|
| `on_conflict` | `no-delete` | Es wird nie etwas Lokales gelöscht. Ändert sich eine Datei in ILIAS, wird sie überschrieben. Der PFERD-Standard `prompt` würde im Container ohne Tastatur hängen. |
| `redownload` | `never-smart` | Schon geladene Dateien werden nur neu geladen, wenn sie sich offenbar geändert haben (Standard, hier ausdrücklich). |
| `videos` | `no` | Keine Vorlesungsvideos (sehr groß). Mit `yes` lädt PFERD auch die Opencast-Videos. |
| `forums` | `no` | Keine Forenbeiträge. |
| `links` | `internet-shortcut` | Links als `.url`-Datei. |
| `tasks`, `task_delay` | `1`, `0.5` | Rücksicht auf ILIAS: eine Anfrage nach der anderen mit einer halben Sekunde Pause. Die PFERD-Doku bittet darum, nicht mehr als einen Task zu nutzen. |
| `skip` | (aus) | `skip = yes` lässt einen Kurs aus, z. B. nach der Klausur. Die Dateien bleiben liegen. |
| `transform` | (Beispiel) | Umbenennen und Auslassen: Der Beispielblock lässt Ordner wie „Klausuranmeldung“ und „Videos“ aus und benennt „Übungsblätter“ in „Übung“ um. Der Befehl `… pferd --config /config/pferd.cfg --debug-transforms` zeigt, welche Regel wann greift. |

Als Vorlage ist außerdem ein Abschnitt für **alle abonnierten Kurse** (`target = desktop`) vorbereitet: Neue Semester kommen dann ohne Kurs-IDs. Er lädt aber alles, was du abonniert hast.

### Altklausuren

PDFs mit „Klausur“ im Datei- oder Ordnernamen zeigt Orbit beim Fach unter **Altklausuren → Im ILIAS-Ordner**, mit Link zur Lösung, wenn es eine gleichnamige mit „Lösung“ gibt. Für WT liegen die Altklausuren laut Institut im ILIAS-Klausurarchiv. Trag es als eigenen Abschnitt ein (Vorlage am Ende von `pferd.example.cfg`), z. B. `[crawl:Wahrscheinlichkeitstheorie Klausuren]`. Klausurtermine, Anmeldung, Einsicht und Ergebnisse zählen nicht als Altklausur.

### Wenn etwas nicht klappt

| Meldung auf der ILIAS-Seite | Was tun |
|---|---|
| ILIAS lehnt die Anmeldung ab | `pferd/login.txt` prüfen (KIT-Passwort abgelaufen?), neues Passwort eintragen, **Jetzt prüfen**. |
| ILIAS will eine neue Datenfreigabe | Einmal im Browser bei ILIAS anmelden und die Freigabe bestätigen. |
| Die Zugangsdatei fehlt oder ist falsch aufgebaut | `pferd/login.txt` hat genau zwei Zeilen: `username=…` und `password=…`. |
| Die PFERD-Einstellungen enthalten einen Fehler | `pferd/pferd.cfg` mit `pferd.example.cfg` vergleichen, der Text von PFERD steht aufgeklappt darunter. |
| PFERD hat sich noch nicht gemeldet | Läuft der Container? `docker compose ps`, `COMPOSE_PROFILES` mit `pferd`, `pferd-status/` angelegt? |
| PFERD läuft nicht mehr nach Plan / antwortet nicht mehr | `docker compose restart pferd`, danach `docker compose logs pferd`. |
| Orbit kann den Auftrag nicht ablegen | `chmod 777 pferd-status`, dann `docker compose restart pferd`. |

## 9. Notion verbinden (optional)

Orbit zeigt dann deine Notizen pro Fach, schlägt aus deinen Vorlesungsnotizen Themen vor, lädt Stofflisten direkt aus einer Notion-Seite und legt zu einer ILIAS-Datei mit einem Tipp eine neue Zusammenfassung an. Wenn du eine Aufgaben-Datenbank hast, gleicht Orbit sie in beide Richtungen ab.

1. Im Notion-Entwicklerportal **app.notion.com/developers/connections** unter „Developer connections“ auf **New connection** gehen. Name „Orbit“, Authentifizierung „API token“, anlegen. Dafür musst du Besitzer des Workspace sein.
2. Im Tab **Configuration** den API-Token kopieren und in die `.env` eintragen:
   ```
   NOTION_TOKEN=...
   ```
3. `docker compose up -d` (übernimmt den Token).
4. In Notion die Datenbank **Notes** öffnen, oben rechts **•••** → **Verbindungen** → **Verbindung hinzufügen** → Orbit. Seiten mit Stofflisten, die du laden willst, genauso freigeben (Unterseiten erben die Freigabe).
5. In Orbit unter **Mehr → Notion** die Datenbank wählen. Orbit erkennt Modul, Typ, Datum und Bereich selbst. Für neue Zusammenfassungen kannst du die Orbit-Gliederung oder eine deiner Notion-Vorlagen (z. B. „Vorlesungsnotizen“) nehmen.

Orbit gleicht alle 10 Minuten ab. Wird eine verknüpfte Aufgabe in Orbit gelöscht, bleibt sie in Notion stehen und kommt nicht zurück.

## 10. Siri, Kurzbefehle, Widget und Tastenkürzel

Unter **Mehr → Siri und Kurzbefehle** einen Schlüssel erzeugen. Dort stehen auch fertige Rezepte, z. B. „Hey Siri, TGI lernen“ startet den Timer, „Hey Siri, Orbit Briefing“ liest dein Briefing vor.

Für ein Widget auf dem Homescreen oder Sperrbildschirm:

1. Die kostenlose App **Scriptable** aus dem App Store laden.
2. In Orbit unter **Mehr → Siri und Kurzbefehle → Widget** auf **Skript kopieren** tippen. Orbit legt dafür einen eigenen Schlüssel an und trägt Adresse und Schlüssel ins Skript ein.
3. In Scriptable auf **+** tippen, einfügen und das Skript „Orbit“ nennen.
4. Homescreen lange drücken → **+** → Scriptable → Größe wählen. Das Widget antippen und bei „Script“ Orbit auswählen. Für den Sperrbildschirm genauso über „Sperrbildschirm anpassen“.

Das Widget zeigt den nächsten Termin oder Lernblock, den Klausur-Countdown, offene Aufgaben, Karteikarten und die Lernzeit; abends, wenn heute nichts mehr kommt, den Anfang von morgen. Ohne Netz zeigt es den letzten Stand und lässt schon Vergangenes weg; ist der Stand von einem früheren Tag, rechnet es nur noch den Countdown weiter. iOS entscheidet selbst, wann es Widgets neu lädt, Orbit bittet um ein Neuladen, sobald ein Block beginnt oder endet. Den Schlüssel kannst du in Orbit jederzeit löschen.

### Auf dem Laptop

- **Strg K** (Mac: ⌘K) oder **/** öffnet die Suche über Aufgaben, Themen, Klausuren, Notion-Notizen und ILIAS-Dateien (auch im Text der PDFs). Dort kannst du auch direkt eine Aufgabe anlegen oder einen Timer starten.
- **N** neue Aufgabe, **T** Timer starten oder stoppen, **1** bis **5** für Heute, Lernen, Zeit, Aufgaben und Mensa, **R** Wochenrückblick, **K** Karteikarten lernen, **?** zeigt alle Kürzel.
- Beim Karteikarten-Lernen deckt die **Leertaste** die Antwort auf, **1** bis **4** bewerten (Nochmal, Schwer, Gut, Leicht).

## 11. Sichern, zurückspielen und aktualisieren

**Orbit sichert sich selbst.** Jede Nacht um 3:30 legt Orbit eine Kopie der ganzen Datenbank (Zeiten, Themen, Karten, Aufgaben, Einstellungen) in `data/backups/` ab und behält die letzten 14 Tage. Vor jedem Update, das die Datenbank umstellt, kommt eine zusätzliche Kopie dazu (`orbit-vor-update-…`). Wann zuletzt gesichert wurde, steht in Orbit unter **Mehr → Sicherung** und auf der Einrichtungsseite.

Gegen eine kaputte SD-Karte hilft das allein nicht, weil die Sicherungen auf derselben Karte liegen. Darum ab und zu unter **Mehr → Sicherung → Kopie herunterladen** eine Kopie auf den Laptop oder in die Cloud legen (eine Datei, wenige MB).

```sh
./scripts/backup.sh                          # sofort sichern (z. B. vor Experimenten)
./scripts/zurueckspielen.sh                  # zeigt alle Sicherungen
./scripts/zurueckspielen.sh orbit-2027-02-17.db   # auf diesen Stand zurücksetzen
./scripts/update.sh                          # sichern, neuesten Code holen (git pull), neu bauen, neu starten
```

Beim Zurückspielen fragt das Skript nach, sichert den jetzigen Stand als `orbit-vor-zurueckspielen-…` (so ist es selbst rückgängig zu machen), hält Orbit kurz an, tauscht die Datenbank und startet Orbit wieder. Eine heruntergeladene Kopie legst du dafür vorher nach `data/backups/`, zum Beispiel vom Laptop aus mit `scp orbit-2027-02-17.db pi@<pi>:~/orbit/data/backups/`.

Danach in Orbit einmal neu anmelden, falls die Sicherung älter als deine Anmeldung ist.

## Fehlersuche

Zuerst in Orbit unter **Mehr → Einrichtung** auf **Prüfen** tippen, oder auf dem Pi:

```sh
./scripts/einrichten.sh --pruefen     # dieselbe Liste im Terminal, fragt nichts
docker compose logs --tail 50 orbit   # die letzten Meldungen von Orbit
```

| Problem | Lösung |
|---|---|
| `Permission denied` beim Skript | `chmod +x scripts/*.sh` im Orbit-Ordner (passiert, wenn der Ordner ohne Zip kopiert wurde). |
| `Kann die Datenbank … nicht anlegen` | `mkdir -p data ilias pferd-status` im Orbit-Ordner, dann `docker compose up -d`. Falls die Ordner root gehören: `sudo chown -R $USER data`. |
| Login klappt nicht | `ORBIT_PASSWORD` in der `.env` prüfen, `docker compose up -d` (übernimmt das neue Passwort). |
| Keine Mitteilungen auf dem iPhone | Orbit muss vom Home-Bildschirm geöffnet sein, über HTTPS laufen und unter Einstellungen → Mitteilungen → Orbit erlaubt sein. Ruhezeit in Orbit prüfen. |
| Google: `redirect_uri_mismatch` | Die Weiterleitungs-URI in der Google Console muss exakt `ORBIT_PUBLIC_URL` + `/api/google/callback` sein. |
| Mensa oder Wetter fehlen | `docker compose logs orbit` zeigt den Fehler. Der Pi braucht Internet. Orbit zeigt sonst den letzten Stand. |
| Notion: „lehnt den Token ab“ | Token in der `.env` prüfen (ohne Leerzeichen), dann `docker compose up -d`. |
| Notion: Datenbank erscheint nicht | Die Datenbank in Notion über ••• → Verbindungen mit „Orbit“ teilen. |
| Widget zeigt „Fehler 401“ | Der Schlüssel wurde gelöscht. In Orbit neu „Skript kopieren“ und in Scriptable ersetzen. |
| Oben steht „Aktionen werden gesendet, sobald es wieder geht“ | Orbit hat Eingaben ohne Netz gemerkt (Aufgaben, Abhaken, Timer, Karteikarten). Sie gehen automatisch raus, sobald der Pi erreichbar ist, mit der Uhrzeit der Eingabe. Läuft der Pi? |
| Cloudflare-Dienst startet ständig neu | Kein `CLOUDFLARE_TUNNEL_TOKEN` gesetzt. Token eintragen oder `tunnel` aus `COMPOSE_PROFILES` entfernen. |
| Daten weg oder etwas kaputt gespielt | `./scripts/zurueckspielen.sh` zeigt die Sicherungen der letzten 14 Tage, dann mit dem Namen zurückspielen (Schritt 11). |
| Oben steht „Orbit ist gerade nicht erreichbar (läuft der Pi?)“ | Das iPhone hat Netz, aber der Pi antwortet nicht. Orbit zeigt den letzten Stand und merkt sich Eingaben. Pi und Tunnel prüfen: `docker compose ps`. Sobald er wieder läuft, holt Orbit alles von selbst nach. |
| Lernplan hat einen Sonntag verplant | Den hast du bei „passt nicht mehr“ dazugenommen. Unter **Lernplan → Freie Tage → Zusätzliche Lerntage** mit dem X wieder freigeben. |
| Uhrzeiten falsch | Der Container läuft fest auf Europe/Berlin. Die Uhr des Pi muss stimmen (`timedatectl`). |
