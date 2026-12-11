#!/bin/sh
# Ruft PFERD in einer Schleife auf. Konfiguration: /config/pferd.cfg, Zugangsdaten: /config/login.txt
INTERVAL=${PFERD_INTERVAL_MINUTES:-180}
if [ ! -f /config/pferd.cfg ]; then
  echo "Keine /config/pferd.cfg gefunden. Vorlage: pferd/pferd.example.cfg kopieren und anpassen."
  sleep 3600
  exit 1
fi
while true; do
  HOUR=$(date +%H)
  # nachts (1-6 Uhr) nicht synchronisieren
  if [ "$HOUR" -ge 6 ] || [ "$HOUR" -lt 1 ]; then
    echo "[pferd] $(date '+%d.%m. %H:%M') Synchronisiere ILIAS..."
    pferd --config /config/pferd.cfg --no-status --report --no-check-for-updates || echo "[pferd] Fehler, nächster Versuch in ${INTERVAL} min"
  fi
  sleep $((INTERVAL * 60))
done
