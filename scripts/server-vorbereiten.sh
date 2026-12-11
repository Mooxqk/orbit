#!/usr/bin/env bash
# Frischen Ubuntu-Server (z. B. Azure, siehe docs/ONLINE.md) für Orbit vorbereiten:
# installiert Docker und legt bei wenig Arbeitsspeicher 2 GB Auslagerungsspeicher an (für den ersten Build).
#
#   cd ~/orbit && ./scripts/server-vorbereiten.sh
#
# Danach einmal ab- und wieder anmelden und ./scripts/einrichten.sh --server starten.
set -euo pipefail

if ! command -v docker > /dev/null 2>&1; then
  echo "Docker wird installiert …"
  curl -fsSL https://get.docker.com | sudo sh
else
  echo "Docker ist schon da."
fi
sudo usermod -aG docker "$USER"

mem=$(free -m | awk '/^Mem:/ {print $2}')
if [ "$mem" -lt 2000 ] && [ -z "$(swapon --show --noheadings)" ]; then
  echo "Nur ${mem} MB Arbeitsspeicher: lege 2 GB Auslagerungsspeicher an …"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile > /dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab > /dev/null
fi

echo
echo "Fertig. Jetzt einmal abmelden (exit), wieder per ssh anmelden und dann:"
echo "  cd ~/orbit && ./scripts/einrichten.sh --server"
