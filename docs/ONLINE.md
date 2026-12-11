# Orbit online statt auf dem Pi (Azure for Students)

Orbit läuft hier auf einem kleinen Server von Microsoft in Frankfurt. Für Studierende ist das kostenlos: keine Kreditkarte, 100 $ Guthaben für 12 Monate, dazu ein kleiner Linux-Server 12 Monate gratis. Mit der KIT-Mail lässt es sich jedes Jahr verlängern. Ist das Guthaben aufgebraucht, hält Azure das Abo nur an, es entstehen keine Kosten.

Dauer: etwa 30 Minuten, davon 10 Minuten Warten auf den ersten Build. Später auf den Pi umziehen geht mit einer Sicherung (Schritt 7).

## 1. Azure for Students freischalten

1. <https://azure.microsoft.com/free/students> öffnen, **Jetzt aktivieren**.
2. Mit deiner KIT-Mail (`…@student.kit.edu`) anmelden oder ein Microsoft-Konto damit anlegen und die Bestätigung aus dem Postfach abschließen.
3. Danach landest du im Azure-Portal (<https://portal.azure.com>).

## 2. Server anlegen

Im Portal oben **Virtuelle Computer → Erstellen → Virtueller Azure-Computer**:

| Feld | Wert |
|---|---|
| Abonnement | Azure for Students |
| Ressourcengruppe | neu: `orbit` |
| Name | `orbit` |
| Region | **(Europe) Germany West Central** |
| Image | **Ubuntu Server 24.04 LTS – x64** |
| Größe | **B1s** (1 vCPU, 1 GiB). Ist sie nicht verfügbar: **B2ats v2**. Beide sind 12 Monate gratis. |
| Authentifizierungstyp | **Kennwort**, Benutzername `orbit`, ein langes Kennwort (im Schlüsselbund speichern) |
| Öffentliche Eingangsports | **SSH (22), HTTP (80), HTTPS (443)** |

Unter **Datenträger**: Betriebssystemdatenträger **Standard-SSD**. Unter **Verwaltung**: automatisches Herunterfahren **aus** lassen, sonst schläft Orbit nachts und schickt kein Morgenbriefing.

**Überprüfen + erstellen → Erstellen**. Nach etwa einer Minute ist der Server da.

## 3. Einen festen Namen geben

Ohne Namen gibt es kein https und damit keine Mitteilungen auf dem iPhone.

1. Im Server auf **Übersicht → Öffentliche IP-Adresse** (der blaue Link) klicken.
2. **Konfiguration → DNS-Namensbezeichnung**: `orbit-max` (oder ein anderer freier Name) → **Speichern**.
3. Darunter steht jetzt der volle Name, z. B. `orbit-max.germanywestcentral.cloudapp.azure.com`. Den brauchst du gleich.

## 4. Orbit hochladen und einrichten

Auf dem Windows-Laptop **PowerShell** öffnen (ssh und scp sind dabei), in den Ordner mit `orbit-app.zip` wechseln und mit deinem Servernamen:

```powershell
scp orbit-app.zip orbit@orbit-max.germanywestcentral.cloudapp.azure.com:~
ssh orbit@orbit-max.germanywestcentral.cloudapp.azure.com
```

Beim ersten Mal `yes` tippen, dann das Kennwort. Jetzt bist du auf dem Server:

```sh
sudo apt-get update && sudo apt-get install -y unzip
unzip orbit-app.zip && cd orbit
./scripts/server-vorbereiten.sh
exit
```

Wieder anmelden (`ssh orbit@…`) und einrichten:

```sh
cd orbit && ./scripts/einrichten.sh --server
```

Das Skript fragt nach dem Servernamen aus Schritt 3, erzeugt ein Passwort für Orbit (notieren) und fragt die optionalen Zugänge ab. Leer lassen geht, du kannst es später noch einmal starten. Der erste Build dauert 5 bis 10 Minuten. Danach holt Orbit sich das https-Zertifikat selbst.

## 5. Google Calendar verbinden

Wie in [EINRICHTUNG.md, Schritt 4](EINRICHTUNG.md#4-google-calendar-verbinden), nur mit deinem Servernamen als Weiterleitung:

```
https://orbit-max.germanywestcentral.cloudapp.azure.com/api/google/callback
```

Client-ID und Schlüssel dann mit `./scripts/einrichten.sh --server` eintragen.

## 6. Auf dem iPhone

`https://orbit-max.germanywestcentral.cloudapp.azure.com` in Safari öffnen, anmelden, **Teilen → Zum Home-Bildschirm**. Ab hier wie in [EINRICHTUNG.md ab Schritt 6](EINRICHTUNG.md#6-als-app-installieren). ILIAS mit PFERD (Schritt 8) und Notion (Schritt 9) funktionieren auf dem Server genauso.

## 7. Später auf den Pi umziehen

1. In Orbit **Mehr → Sicherung → Kopie herunterladen**.
2. Auf dem Pi nach [EINRICHTUNG.md](EINRICHTUNG.md) einrichten, die Datei nach `orbit/data/backups/` kopieren und `./scripts/zurueckspielen.sh` starten.
3. In der Google Cloud Console die Weiterleitung auf die neue Adresse ändern.
4. Im Azure-Portal die Ressourcengruppe `orbit` löschen.

## Aktualisieren

Neue `orbit-app.zip` wie in Schritt 4 hochladen, dann auf dem Server:

```sh
unzip -o orbit-app.zip && cd orbit && ./scripts/update.sh
```

## Wenn etwas hakt

| Problem | Lösung |
|---|---|
| Seite lädt nicht, Browser meldet Zertifikatsfehler | Ports 80 und 443 offen? Im Portal unter **Netzwerk** prüfen. Dann `docker compose logs --tail 30 caddy`. |
| `B1s` ist nicht wählbar | **B2ats v2** nehmen oder Region **West Europe** |
| Build bricht ab („killed“) | `./scripts/server-vorbereiten.sh` noch einmal starten (legt Auslagerungsspeicher an), dann `docker compose up -d --build` |
| Kein Morgenbriefing | Automatisches Herunterfahren im Portal unter **Vorgänge → Automatisch herunterfahren** ausschalten |
