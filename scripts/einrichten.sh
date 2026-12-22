#!/usr/bin/env bash
# Orbit einrichten (Raspberry Pi oder Server im Internet): fragt die wichtigsten Angaben ab,
# schreibt die .env, startet Orbit und prüft danach, was noch fehlt. Kann jederzeit erneut laufen.
#
#   cd ~/orbit && ./scripts/einrichten.sh
#
# Optionen:
#   --server     Server im Internet (z. B. Azure): https direkt über Caddy statt Cloudflare Tunnel
#   --nur-env    nur die .env schreiben, nichts starten
#   --pruefen    nur die Prüfung zeigen (Orbit muss laufen)
set -euo pipefail
cd "$(dirname "$0")/.."

NUR_ENV=0
NUR_PRUEFEN=0
SERVER=0
for a in "$@"; do
  case "$a" in
    --server) SERVER=1 ;;
    --nur-env) NUR_ENV=1 ;;
    --pruefen) NUR_PRUEFEN=1 ;;
    -h | --help)
      sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unbekannte Option: $a" >&2
      exit 2
      ;;
  esac
done

if [ -t 1 ]; then
  B=$'\e[1m' G=$'\e[32m' Y=$'\e[33m' R=$'\e[31m' D=$'\e[90m' N=$'\e[0m'
else
  B="" G="" Y="" R="" D="" N=""
fi
ok() { echo "${G}✓${N} $*"; }
hinweis() { echo "${Y}!${N} $*"; }
fehler() { echo "${R}✗${N} $*" >&2; }
titel() { echo; echo "${B}$*${N}"; }

# Fragt nach einem Wert. $1 Text, $2 Vorgabe. Antwort in $ANTWORT.
frage() {
  local text="$1" vorgabe="${2:-}" eingabe=""
  if [ -n "$vorgabe" ]; then
    read -r -p "$text [${vorgabe}]: " eingabe || true
  else
    read -r -p "$text: " eingabe || true
  fi
  ANTWORT="${eingabe:-$vorgabe}"
}

# Wie frage, aber ohne Echo (für Passwörter und Tokens)
frage_geheim() {
  local text="$1" vorhanden="${2:-}" eingabe=""
  if [ -n "$vorhanden" ]; then
    read -r -s -p "$text [Enter = behalten]: " eingabe || true
  else
    read -r -s -p "$text [Enter = überspringen]: " eingabe || true
  fi
  echo
  ANTWORT="${eingabe:-$vorhanden}"
}

ja() {
  local antwort=""
  read -r -p "$1 [J/n]: " antwort || true
  [[ ! "$antwort" =~ ^[nN] ]]
}

# Liest einen Wert aus der .env (ohne Anführungszeichen)
lies() {
  [ -f .env ] || return 0
  grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true
}

# Setzt KEY=VALUE in der .env, ohne die Kommentare zu verlieren
setze() {
  local key="$1" value="$2"
  if grep -qE "^$key=" .env; then
    K="$key" V="$value" awk 'BEGIN { k = ENVIRON["K"]; v = ENVIRON["V"] } index($0, k "=") == 1 { print k "=" v; next } { print }' .env > .env.neu
    mv .env.neu .env
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}

zufall() {
  LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "${1:-16}" || true
}

pruefen() {
  titel "Prüfung"
  if docker compose exec -T orbit node --no-warnings=ExperimentalWarning dist/doctor.js; then
    ok "Keine Probleme gefunden."
  else
    hinweis "Siehe oben. Die Anleitung steht in docs/EINRICHTUNG.md."
  fi
}

if [ "$NUR_PRUEFEN" = 1 ]; then
  pruefen
  exit 0
fi

echo "${B}Orbit einrichten${N}"
echo "${D}Enter übernimmt den Vorschlag in eckigen Klammern. Alles lässt sich später in der Datei .env ändern.${N}"

# ---------- Voraussetzungen ----------
if [ "$NUR_ENV" = 0 ]; then
  titel "1. Voraussetzungen"
  if ! command -v docker > /dev/null 2>&1; then
    fehler "Docker fehlt. Installieren mit:"
    echo "    curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker \$USER"
    echo "  Danach einmal ab- und wieder anmelden und dieses Skript erneut starten."
    exit 1
  fi
  if ! docker info > /dev/null 2>&1; then
    fehler "Docker läuft, aber du darfst es nicht benutzen. Einmal: sudo usermod -aG docker \$USER, dann ab- und wieder anmelden."
    exit 1
  fi
  if ! docker compose version > /dev/null 2>&1; then
    fehler "docker compose fehlt. Mit dem offiziellen Installationsskript (get.docker.com) ist es dabei."
    exit 1
  fi
  ok "Docker $(docker version --format '{{.Server.Version}}' 2> /dev/null || echo '') mit Compose"
  arch=$(uname -m)
  if [ "$arch" != "aarch64" ] && [ "$arch" != "x86_64" ]; then
    hinweis "Architektur $arch: Orbit braucht ein 64-Bit-System (Raspberry Pi OS 64-Bit)."
  fi
fi

mkdir -p data ilias pferd-status
ok "Ordner data, ilias und pferd-status sind da"

# ---------- .env ----------
titel "2. Grundeinstellungen"
if [ ! -f .env ]; then
  cp .env.example .env
  ok ".env aus der Vorlage angelegt"
else
  ok ".env gefunden, vorhandene Werte werden als Vorschlag angezeigt"
fi
chmod 600 .env

frage "Dein Vorname" "$(lies ORBIT_NAME)"
setze ORBIT_NAME "${ANTWORT:-Max}"

pw="$(lies ORBIT_PASSWORD)"
if [ -z "$pw" ] || [ "$pw" = "bitte-aendern" ]; then
  frage_geheim "Passwort für Orbit (mind. 8 Zeichen, leer = zufällig erzeugen)" ""
  if [ -z "$ANTWORT" ]; then
    ANTWORT="$(zufall 16)"
    echo "  Dein Passwort: ${B}${ANTWORT}${N}  (jetzt notieren, z. B. im iPhone-Schlüsselbund)"
  elif [ "${#ANTWORT}" -lt 8 ]; then
    hinweis "Kürzer als 8 Zeichen. Orbit nimmt es trotzdem, die Einrichtungsprüfung warnt aber."
  fi
  setze ORBIT_PASSWORD "$ANTWORT"
else
  if ja "Passwort behalten?"; then :; else
    frage_geheim "Neues Passwort" ""
    [ -n "$ANTWORT" ] && setze ORBIT_PASSWORD "$ANTWORT"
  fi
fi

ip=$(hostname -I 2> /dev/null | awk '{print $1}')
if [ "$SERVER" = 1 ]; then
  # Server im Internet: Caddy holt das Zertifikat für den Servernamen, Port 8080 bleibt intern
  vorschlag="$(lies ORBIT_DOMAIN)"
  echo "${D}Der Name deines Servers, bei Azure der DNS-Name der öffentlichen IP (Anleitung docs/ONLINE.md, Schritt 3).${N}"
  while true; do
    frage "Servername" "$vorschlag"
    domain="${ANTWORT#https://}"
    domain="${domain#http://}"
    domain="${domain%/}"
    if [[ "$domain" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then break; fi
    hinweis "Bitte nur den Namen, z. B. orbit-max.germanywestcentral.cloudapp.azure.com"
  done
  setze ORBIT_DOMAIN "$domain"
  setze ORBIT_BIND "127.0.0.1"
  url="https://$domain"
  ok "Adresse von Orbit: $url"
else
  vorschlag="$(lies ORBIT_PUBLIC_URL)"
  if [ -z "$vorschlag" ] || [ "$vorschlag" = "https://orbit.deine-domain.de" ]; then vorschlag="http://${ip:-raspberrypi.local}:8080"; fi
  echo "${D}Die https-Adresse kommt vom Cloudflare Tunnel (Anleitung Schritt 3). Ohne sie erst einmal die Heimnetz-Adresse nehmen.${N}"
  while true; do
    frage "Adresse von Orbit" "$vorschlag"
    url="${ANTWORT%/}"
    if [[ "$url" =~ ^https?://[^/]+$ ]]; then break; fi
    hinweis "Bitte in der Form https://orbit.deinedomain.de (ohne Pfad)"
  done
fi
setze ORBIT_PUBLIC_URL "$url"

titel "3. Verbindungen (alles optional, später nachtragbar)"
tunnel=""
if [ "$SERVER" = 0 ]; then
  echo "${D}Cloudflare Tunnel: der lange Wert hinter --token im Cloudflare-Dashboard.${N}"
  frage_geheim "Cloudflare-Tunnel-Token" "$(lies CLOUDFLARE_TUNNEL_TOKEN)"
  setze CLOUDFLARE_TUNNEL_TOKEN "$ANTWORT"
  tunnel="$ANTWORT"
fi

echo "${D}Google: Client-ID und Schlüssel aus der Google Cloud Console (Anleitung Schritt 4).${N}"
frage "Google-Client-ID" "$(lies GOOGLE_CLIENT_ID)"
setze GOOGLE_CLIENT_ID "$ANTWORT"
gid="$ANTWORT"
if [ -n "$gid" ]; then
  frage_geheim "Google-Clientschlüssel" "$(lies GOOGLE_CLIENT_SECRET)"
  setze GOOGLE_CLIENT_SECRET "$ANTWORT"
  [ -n "$ANTWORT" ] && echo "  In der Google Cloud Console als Weiterleitung eintragen: ${B}${url}/api/google/callback${N}"
fi

echo "${D}Notion: API-Token deiner Verbindung „Orbit“ (Anleitung Schritt 9).${N}"
frage_geheim "Notion-Token" "$(lies NOTION_TOKEN)"
setze NOTION_TOKEN "$ANTWORT"

# Welche Zusatzdienste starten? (COMPOSE_PROFILES liest docker compose direkt aus der .env)
profile=()
[ -n "$tunnel" ] && profile+=("tunnel")
[ "$SERVER" = 1 ] && profile+=("https")
if [ -f pferd/pferd.cfg ] && [ -f pferd/login.txt ]; then
  profile+=("pferd")
  ok "PFERD-Konfiguration gefunden, ILIAS-Abgleich wird mitgestartet"
fi
setze COMPOSE_PROFILES "$(IFS=,; echo "${profile[*]:-}")"
chmod 600 .env
ok ".env gespeichert (nur für dich lesbar)"

if [ "$NUR_ENV" = 1 ]; then
  echo
  echo "Fertig. Starten mit: docker compose up -d --build"
  exit 0
fi

# ---------- Starten ----------
titel "4. Orbit starten"
echo "${D}Der erste Build dauert 5 bis 10 Minuten.${N}"
docker compose up -d --build
echo -n "Warte auf Orbit "
for i in $(seq 1 90); do
  if docker compose exec -T orbit node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" > /dev/null 2>&1; then
    echo
    ok "Orbit läuft"
    break
  fi
  echo -n "."
  sleep 2
  if [ "$i" = 90 ]; then
    echo
    fehler "Orbit antwortet nicht. Logs ansehen mit: docker compose logs --tail 50 orbit"
    exit 1
  fi
done

# ---------- Sicherung ----------
titel "5. Sicherung"
ok "Orbit sichert sich selbst: jede Nacht um 3:30 nach data/backups (14 Tage) und vor jedem Update"
hinweis "Für alle Fälle: ab und zu in Orbit unter Mehr → Sicherung eine Kopie herunterladen"
if crontab -l 2> /dev/null | grep -qF "scripts/backup.sh"; then
  hinweis "Die alte Cron-Zeile für scripts/backup.sh ist nicht mehr nötig (crontab -e, Zeile löschen)"
fi

pruefen

titel "So geht es weiter"
echo "  1. Auf dem iPhone in Safari ${B}${url}${N} öffnen und anmelden."
echo "  2. Teilen → „Zum Home-Bildschirm“, dann Orbit von dort öffnen."
echo "  3. In Orbit unter Mehr → Einrichtung die restlichen Punkte abhaken."
[[ "$url" == http://* ]] && echo "  ${Y}Hinweis:${N} Mit http:// gibt es auf dem iPhone keine Mitteilungen. Sobald der Tunnel steht, dieses Skript noch einmal starten."
[ "$SERVER" = 1 ] && echo "  ${D}Das https-Zertifikat holt Caddy beim ersten Aufruf, das kann eine halbe Minute dauern. Klappt es nicht: docker compose logs --tail 30 caddy${N}"
exit 0
