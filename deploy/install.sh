#!/bin/bash
# Schreibwerkstatt – Installer
# Läuft als root im Prod-LXC (Erst-Installation; Updates macht deploy/deploy.sh)
# Usage: bash install.sh

set -euo pipefail

INSTALL_DIR="/opt/schreibwerkstatt"
SERVICE="schreibwerkstatt"
PORT=3737
# Dienst-User aus deploy/schreibwerkstatt.service (User=…) und deploy/deploy.sh (SW_OWNER).
APP_USER="github-runner"

echo ""
echo "=== Schreibwerkstatt Installer ==="
echo ""

# Node.js prüfen — fehlt es oder ist es älter als package.json#engines (NODE_MIN),
# wird Node NODE_MAJOR installiert (dieselbe Version wie Prod und Demo). Ein
# vorhandenes Node innerhalb von engines bleibt; Major-Wechsel einer bestehenden
# Installation: docs/deployment.md#node-major-wechseln. Native Module wie
# better-sqlite3 liefern für ältere Majors keine Prebuilds mehr; ohne
# Build-Toolchain scheitert dann `npm install`.
NODE_MIN=24
NODE_MAJOR=26
# Build-Toolchain: npm baut better-sqlite3 beim Install per node-gyp aus
# binding.gyp, auch wo ein Prebuild passen wuerde — ohne make/g++ bricht
# `npm install` (und jeder spaetere Deploy) mit `not found: make` ab.
# sqlite3-CLI: deploy/backup.sh sichert die DB per `sqlite3 .backup` — fehlt es,
# bricht jeder Deploy am Pre-Deploy-Backup ab und der Backup-Timer scheitert.
apt-get update -qq && apt-get install -y make g++ python3 sqlite3

# Dienst-User anlegen, falls er fehlt (die Unit laeuft als $APP_USER).
if ! id "$APP_USER" &>/dev/null; then
  echo "Lege Dienst-User $APP_USER an..."
  useradd -m -s /bin/bash "$APP_USER"
fi

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if ! command -v node &>/dev/null || [ "$(node_major)" -lt "$NODE_MIN" ]; then
  echo "Node.js fehlt oder ist zu alt. Installiere Node.js ${NODE_MAJOR} (LTS)..."
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
if [ "$(node_major)" -lt "$NODE_MIN" ]; then
  echo "Node.js $(node -v) ist noch zu alt — altes nodejs/npm-Paket entfernen (apt-get remove nodejs npm) und erneut starten." >&2
  exit 1
fi
echo "Node.js: $(node -v)"

# Zielverzeichnis anlegen
echo "Installiere nach $INSTALL_DIR..."
mkdir -p "$INSTALL_DIR"
cp -r . "$INSTALL_DIR/"

# npm install
cd "$INSTALL_DIR"
echo "Installiere npm-Abhängigkeiten..."
npm install --omit=dev --quiet

# Der Installer laeuft als root, der Dienst als $APP_USER: ohne chown kann er
# weder .env lesen noch die DB anlegen (SQLITE_CANTOPEN beim Start). backup/
# vorab anlegen — sonst entsteht es beim ersten Deploy als root (deploy.sh ruft
# backup.sh als root) und der Backup-Timer (User=$APP_USER) kann nicht schreiben.
mkdir -p "$INSTALL_DIR/backup"
chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"

# Systemd Service installieren
echo "Installiere systemd service..."
cp deploy/schreibwerkstatt.service "/etc/systemd/system/${SERVICE}.service"

# Backup-Service + täglicher Timer (Config via .env; siehe deploy/backup.sh)
echo "Installiere Backup-Timer..."
cp deploy/schreibwerkstatt-backup.service /etc/systemd/system/
cp deploy/schreibwerkstatt-backup.timer   /etc/systemd/system/
chmod +x "$INSTALL_DIR/deploy/backup.sh"

systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl enable --now schreibwerkstatt-backup.timer
systemctl restart "$SERVICE"

# Status prüfen
sleep 1
if systemctl is-active --quiet "$SERVICE"; then
  echo ""
  echo "✓ Schreibwerkstatt läuft auf http://$(hostname -I | awk '{print $1}'):${PORT}"
  echo ""
  echo "Nützliche Befehle:"
  echo "  systemctl status $SERVICE"
  echo "  journalctl -u $SERVICE -f"
  echo "  systemctl restart $SERVICE"
else
  echo ""
  echo "✗ Service konnte nicht gestartet werden. Logs:"
  journalctl -u "$SERVICE" -n 20 --no-pager
  exit 1
fi
