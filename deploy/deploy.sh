#!/bin/bash
# CD-Deploy – läuft vom GitHub Actions Runner auf dem LXC
# Erster Install: bash install.sh (Prod) bzw. bash install-demo.sh (Demo)
# Updates: wird automatisch von GitHub Actions aufgerufen
#
# Zwei Ziele, ein Skript. SW_FLAVOUR waehlt das Profil:
#   prod (Default)  /opt/schreibwerkstatt,      Backup-Timer, User github-runner
#   demo            /opt/schreibwerkstatt-demo, Reset-Timer,  User swdemo
# Why kein zweites Deploy-Skript: die nicht-offensichtlichen Teile (rsync
# --delete-Begruendung, Lock-Stempel im node_modules-Baum, der explizite
# sw-manifest-Lauf, der schonende chown-Pass) muessten sonst doppelt gepflegt
# werden — und die Demo faellt beim ersten vergessenen Nachzug still aus.
# Werte muessen zur Installation passen; der Workflow setzt sie explizit.

set -euo pipefail

export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"

# Node-Major vor allem anderen pruefen (package.json#engines: >=22). Das CD
# aktualisiert Node bewusst nicht selbst — ein System-Paket-Upgrade gehoert in
# install.sh/install-demo.sh. Ohne diese Probe scheitert ein zu altes Node erst
# tief in `npm install` am Build eines nativen Moduls.
NODE_MIN_MAJOR=22
NODE_HAVE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_HAVE_MAJOR" -lt "$NODE_MIN_MAJOR" ]; then
  echo "✗ Node $(node -v 2>/dev/null || echo fehlt) ist zu alt, gebraucht wird >= ${NODE_MIN_MAJOR}." >&2
  echo "  Auf der LXC: curl -fsSL https://deb.nodesource.com/setup_${NODE_MIN_MAJOR}.x | bash - && apt-get install -y nodejs" >&2
  exit 1
fi

FLAVOUR="${SW_FLAVOUR:-prod}"
case "$FLAVOUR" in
  prod)
    INSTALL_DIR="${SW_INSTALL_DIR:-/opt/schreibwerkstatt}"
    SERVICE="${SW_SERVICE:-schreibwerkstatt}"
    OWNER="${SW_OWNER:-github-runner}"
    # Muss zu Environment=PORT in deploy/schreibwerkstatt.service passen —
    # nur fuer den Health-Check unten, die Unit setzt den Port selbst.
    PORT="${SW_PORT:-3737}"
    ;;
  demo)
    INSTALL_DIR="${SW_INSTALL_DIR:-/opt/schreibwerkstatt-demo}"
    SERVICE="${SW_SERVICE:-schreibwerkstatt-demo}"
    OWNER="${SW_OWNER:-swdemo}"
    PORT="${SW_PORT:-3738}"
    RUN_USER="$OWNER"
    ;;
  *)
    echo "✗ SW_FLAVOUR muss 'prod' oder 'demo' sein (ist: '$FLAVOUR')"
    exit 2
    ;;
esac

echo "=== Deploy schreibwerkstatt ($FLAVOUR → $INSTALL_DIR, Service $SERVICE) ==="

if [ ! -d "$INSTALL_DIR" ]; then
  echo "✗ $INSTALL_DIR existiert nicht — Erst-Installation fehlt."
  echo "  Prod: bash deploy/install.sh   Demo: bash deploy/install-demo.sh --domain <host>"
  exit 1
fi

# DB-Backup vor Deploy via dediziertes Backup-Script.
# Skript aus Runner-Checkout nutzen (nicht $INSTALL_DIR/deploy/backup.sh) — rsync
# kommt erst danach, neu hinzugefuegte Skripte liegen sonst noch nicht im Ziel.
# Config (Pfad, Retention) via .env – siehe deploy/backup.sh.
#
# Nur auf Prod. Auf der Demo ist der Golden-Snapshot (deploy/demo-reset.sh) die
# Sicherung, und die Live-Daten sind per Definition wegwerfbar. Ein `capture` an
# dieser Stelle waere sogar schaedlich: es wuerde den Stand festschreiben, den
# der letzte Reviewer hinterlassen hat.
if [ "$FLAVOUR" = "prod" ] && [ -f "$INSTALL_DIR/schreibwerkstatt.db" ]; then
  if ! bash ./deploy/backup.sh "$INSTALL_DIR/.env"; then
    echo "✗ DB-Backup fehlgeschlagen – Deploy abgebrochen"
    exit 1
  fi
fi

# Dateien synchronisieren (.env und node_modules bleiben unangetastet).
# --delete: entfernt aus dem Repo geloeschte Dateien auch auf Prod. Ohne diesen
# Flag bleiben Stale-Module liegen und Node-Resolution kann sie statt der
# neuen Variante laden (z.B. lib/foo.js maskiert lib/foo/index.js).
#
# --chown: setzt die Ziel-Ownership direkt beim Transfer. Ohne das uebernimmt
# rsync (als root) den Owner aus dem Runner-Workspace und der chown-Pass unten
# muesste jede synchronisierte Datei nochmal anfassen.
#
# Logs: Winston rotiert nach schreibwerkstatt1.log … schreibwerkstatt5.log (Ziffer
# VOR der Endung, logger.js tailable). Darum `schreibwerkstatt*.log*` und nicht
# `schreibwerkstatt.log*` — sonst raeumt --delete bei jedem Deploy alle
# Rotationen weg und die Log-Historie reicht nur bis zur letzten Rotation.
RSYNC_EXCLUDES=(
  --exclude='.env' --exclude='node_modules' --exclude='.git'
  --exclude='schreibwerkstatt.db' --exclude='schreibwerkstatt.db-wal' --exclude='schreibwerkstatt.db-shm'
  --exclude='schreibwerkstatt*.log*' --exclude='backup' --exclude='backups' --exclude='ai_parse_fails'
  # Marker von deploy/apply-migrations.sh (liegt in $INSTALL_DIR, nicht im Repo).
  # Ohne Exclude loescht --delete ihn bei jedem Deploy, und jede Einmal-Migration
  # (veraPDF, Ghostscript, EPUBCheck …) liefe beim naechsten Deploy erneut.
  --exclude='.deploy-migrations-applied'
  # Gespeicherte Fine-Tuning-Sets (routes/jobs/finetune-export/lib/store.js) —
  # liegen neben der DB und müssen Deploys überleben wie sie.
  --exclude='finetune-exports'
  # Prod-Bündel der Shell: entsteht weiter unten aus dem deployten Stand. Bis
  # dahin liest der noch laufende Server seine Bündel-Dateien von der Platte —
  # `--delete` darf sie ihm nicht unter den Füssen wegziehen.
  --exclude='/dist'
  # Output-Intent-ICC fuer PDF/X-3: per Download geholt, bewusst nicht im Repo
  # (assets/icc/README.md). Ohne Exclude raeumt --delete es bei jedem Deploy weg.
  --exclude='/assets/icc/*.icc'
)

# Demo-Instanz: der Golden-Snapshot und die beiden Marker liegen IM
# Installationsverzeichnis, stehen aber nicht im Repo. Ohne diese Excludes
# raeumt `--delete` sie beim ersten Deploy weg — Snapshot verloren, und
# demo-reset.sh verweigert danach jeden Reset, weil sein Marker-Guard fehlt.
if [ "$FLAVOUR" = "demo" ]; then
  RSYNC_EXCLUDES+=(
    --exclude='demo-golden.db' --exclude='demo-golden.db.new'
    --exclude='.demo-instance' --exclude='.with-export-tools'
  )
fi

rsync -a --delete --chown="$OWNER:$OWNER" "${RSYNC_EXCLUDES[@]}" ./ "$INSTALL_DIR/"

# Ownership auf den App-User setzen — aber nur dort, wo sie abweicht.
# Ein pauschales `chown -R` schreibt sonst bei jedem Deploy ~12k Inodes in
# node_modules neu; auf dem Ceph-RBD-Storage ist das ein Metadaten-Write-Sturm,
# der die parallel laufende Prod-App in den IO-Stall zieht. Der find-Pass liest
# nur Metadaten (page-cached) und schreibt im Normalfall nichts.
find "$INSTALL_DIR" \( ! -user "$OWNER" -o ! -group "$OWNER" \) \
  -exec chown -h "$OWNER:$OWNER" {} +

# Deploy-Migrations: einmalige Scripts unter deploy/migrations/ (z.B. Dateisystem-
# Cleanup, chown-Fixes, sqlite3-Touches). Marker-Datei .deploy-migrations-applied
# in $INSTALL_DIR verhindert Doppellauf. Konvention + Beispiele siehe README.md.
#
# Auf der Demo nur, wenn die Instanz die Export-Werkzeuge ueberhaupt wollte
# (install-demo.sh --with-export-tools setzt den Marker). Die vorhandenen
# Migrations installieren veraPDF/Ghostscript/EPUBCheck, ~200 MB inkl. JRE — das
# soll kein CD-Deploy hinter dem Ruecken einer bewusst schlanken Demo nachziehen.
if [ "$FLAVOUR" = "prod" ] || [ -f "$INSTALL_DIR/.with-export-tools" ]; then
  bash "$INSTALL_DIR/deploy/apply-migrations.sh" "$INSTALL_DIR"
else
  echo "→ Deploy-Migrations uebersprungen (Demo ohne --with-export-tools)"
fi

# Output-Intent-ICC fuer PDF/X-3 bei JEDEM Deploy pruefen, nicht nur einmal ueber
# den Migrations-Marker: fehlt die Datei, faellt der Export still auf ein
# unkonvertiertes PDF zurueck. Das Script laedt nur, wenn kein gueltiges Profil
# da ist. Nicht-fatal: ein Ausfall von color.org darf keinen Deploy verlieren.
if [ "$FLAVOUR" = "prod" ] || [ -f "$INSTALL_DIR/.with-export-tools" ]; then
  if ! bash "$INSTALL_DIR/deploy/migrations/003-install-fogra-icc.sh" "$INSTALL_DIR"; then
    echo "⚠ FOGRA52-ICC fehlt – PDF/X-Export liefert unkonvertierte PDFs"
  fi
fi

# Abhängigkeiten aktualisieren — nur wenn sich das Lockfile geaendert hat.
# `npm install` stat't sonst bei jedem Deploy den kompletten node_modules-Baum,
# um dann nichts zu tun. Der Stempel liegt IM Baum: verschwindet node_modules,
# verschwindet er mit und die Installation laeuft wieder an.
cd "$INSTALL_DIR"
LOCK_STAMP="node_modules/.deployed-lock-sha"
LOCK_WANT=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ "$(cat "$LOCK_STAMP" 2>/dev/null)" = "$LOCK_WANT" ]; then
  echo "→ Dependencies unveraendert (${LOCK_WANT:0:12}) – npm install uebersprungen"
else
  npm install --omit=dev --quiet
  echo "$LOCK_WANT" > "$LOCK_STAMP"
  # npm laeuft als root — Ownership hier nachziehen, solange der Baum warm ist.
  # Der find-Pass oben laeuft vorher und sieht diese Dateien nicht mehr.
  chown -R "$OWNER:$OWNER" node_modules
fi

# Headless-Chromium fuer das serverseitige Diagramm-Rendering
# (lib/mermaid-render.js) — es liefert die Export-Bilder UND das SVG fuer die
# lesenden Bildschirm-Oberflaechen. Fehlt der Browser, zeigen Exporte nur den
# Quelltext und die Leseansichten ziehen den 3,4-MB-mermaid-Bundle nach.
#
# Why hier und nicht als deploy/migrations/-Einmalscript: die Browser-Revision
# haengt an der installierten Playwright-Version. Ein npm-Upgrade zieht eine
# neue Revision, und ein bereits abgehakter Migrations-Marker liesse das
# Rendern danach still ausfallen — es ist non-fatal, es faellt also niemandem
# auf. Darum bei JEDEM Deploy pruefen, aber nur bei Bedarf installieren.
#
# Geprueft wird mit einem echten Launch, nicht mit einem Pfad-Test: das deckt
# die fehlende Binary UND eine fehlende System-Lib in einem Griff ab, und zwar
# genau so, wie die App es tut (--no-sandbox, weil der Dienst im LXC laeuft).
#
# HOME des App-Users ist Pflicht: Playwright sucht unter
# $HOME/.cache/ms-playwright, und systemd setzt HOME aus dem User=-Eintrag der
# Unit. Ein Install als root landete in /root/.cache und bliebe fuer den Dienst
# unsichtbar. Der CLI kommt aus dem deployten Baum (nicht via `npx` aus dem
# Netz), damit die Revision zwingend zur installierten `playwright`-Version passt.
#
# Nicht-fatal wie veraPDF/Ghostscript: ein fehlgeschlagener Browser-Download
# darf keinen Deploy verlieren.
PW_BIN="$INSTALL_DIR/node_modules/.bin/playwright"
APP_HOME="$(getent passwd "$OWNER" | cut -d: -f6 || true)"
PW_PROBE="require('playwright').chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']}).then(b=>b.close())"
# node/npx liegen je nach Host nicht in /usr/bin (nvm). `su` setzt PATH neu,
# also das Verzeichnis des hier laufenden node explizit mitgeben — sonst meldet
# die Probe "kein Chromium", wo nur die Shell kein node findet.
PW_NODE_DIR="$(dirname "$(command -v node || echo /usr/bin/node)")"
PW_ENV="PATH=$PW_NODE_DIR:/usr/local/bin:/usr/bin:/bin HOME='$APP_HOME'"

# Demo nur mit Export-Werkzeugen: Chromium sind ~170 MB, dieselbe Abwaegung wie
# bei den Deploy-Migrations (veraPDF/Ghostscript/EPUBCheck).
if [ "$FLAVOUR" != "prod" ] && [ ! -f "$INSTALL_DIR/.with-export-tools" ]; then
  echo "→ Headless-Chromium uebersprungen (Demo ohne --with-export-tools)"
elif [ ! -x "$PW_BIN" ] || [ -z "$APP_HOME" ]; then
  echo "⚠ Headless-Chromium nicht geprueft (playwright-CLI oder HOME von $OWNER fehlt)"
elif su -s /bin/bash "$OWNER" -c "cd '$INSTALL_DIR' && $PW_ENV node -e \"$PW_PROBE\"" >/dev/null 2>&1; then
  echo "→ Headless-Chromium vorhanden"
else
  echo "→ Headless-Chromium fehlt fuer $OWNER – wird installiert"
  # System-Libs als root (apt-get, idempotent), Browser-Download als App-User.
  "$PW_BIN" install-deps chromium || echo "⚠ playwright install-deps fehlgeschlagen – System-Libs pruefen"
  if su -s /bin/bash "$OWNER" -c "cd '$INSTALL_DIR' && $PW_ENV '$PW_BIN' install chromium"; then
    echo "✓ Headless-Chromium installiert ($APP_HOME/.cache/ms-playwright)"
  else
    echo "⚠ Chromium-Install fehlgeschlagen – Diagramme erscheinen als Quelltext."
    echo "  Behebung von Hand: su -s /bin/bash $OWNER -c \"cd $INSTALL_DIR && HOME=$APP_HOME ./node_modules/.bin/playwright install chromium\""
  fi
fi

# Service-Unit startet via `node server.js` (nicht `npm start`) → das prestart-Hook
# läuft auf Prod nie. Darum den Shell-Cache-Hash hier explizit aus dem deployten
# Asset-Stand regenerieren. Idempotent: rsync lieferte exakt die CI-getesteten
# Files, der Hash ist also identisch zum committeten Manifest.
node scripts/sw-manifest.js
# Prod-Bündel der Shell (scripts/build-bundle.js, docs/architektur.md "Prod-
# Bündel der Shell"): aus dem eben deployten Stand bauen, damit der Quell-Hash
# zum Neustart passt. Der Server nimmt es nur, wenn er passt — sonst liefert er
# die Einzeldateien, die Seite bleibt also auch bei einem Fehler hier benutzbar.
# public/js bleibt vollständig liegen: der Server importiert daraus, und das
# OTA-Editor-ZIP der nativen Clients (lib/editor-bundle.js) packt die
# Einzeldateien.
if node scripts/build-bundle.js; then
  chown -R "$OWNER:$OWNER" dist
else
  echo "⚠ Bündel-Build gescheitert – der Server liefert die Einzeldateien aus."
  rm -rf dist
fi
# Source Maps + Release ans Fehler-Tracking (GlitchTip/Sentry, docs/deployment.md
# "Fehler-Tracking"). Das Bündel traegt Debug-IDs (scripts/bundle-debug-ids.js);
# erst mit den hochgeladenen Maps zeigt GlitchTip Stacks auf die Quelldateien.
# Nur, wenn die .env Token, Organisation und Projekt nennt; nicht fatal und
# gedeckelt — ein nicht erreichbares GlitchTip darf keinen Deploy verlieren.
# sentry-cli auf 2.x gepinnt (Artifact-Bundle-Upload, den GlitchTip ab 4.2 kann).
SENTRY_CLI_VERSION=2.58.6
env_val() { { grep -E "^$1=" "$INSTALL_DIR/.env" 2>/dev/null || true; } | tail -1 | cut -d= -f2- | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//'; }
SENTRY_DSN_VAL="$(env_val SENTRY_DSN)"
SENTRY_AUTH_TOKEN_VAL="$(env_val SENTRY_AUTH_TOKEN)"
SENTRY_ORG_VAL="$(env_val SENTRY_ORG)"
SENTRY_PROJECT_VAL="$(env_val SENTRY_PROJECT)"
if [ -d dist ] && [ -n "$SENTRY_DSN_VAL" ] && [ -n "$SENTRY_AUTH_TOKEN_VAL" ] && [ -n "$SENTRY_ORG_VAL" ] && [ -n "$SENTRY_PROJECT_VAL" ]; then
  SENTRY_RELEASE="$(tr -d '[:space:]' < VERSION)"
  if (
    export SENTRY_URL="$(node -p 'new URL(process.argv[1]).origin' "$SENTRY_DSN_VAL")"
    export SENTRY_AUTH_TOKEN="$SENTRY_AUTH_TOKEN_VAL" SENTRY_ORG="$SENTRY_ORG_VAL" SENTRY_PROJECT="$SENTRY_PROJECT_VAL"
    cli() { timeout 180 npx --yes "@sentry/cli@${SENTRY_CLI_VERSION}" "$@"; }
    cli releases new "$SENTRY_RELEASE" \
      && cli sourcemaps upload --release "$SENTRY_RELEASE" --ext js --ext map dist \
      && cli releases finalize "$SENTRY_RELEASE"
  ); then
    echo "→ Source Maps + Release $SENTRY_RELEASE ans Fehler-Tracking gemeldet"
  else
    echo "⚠ Source-Map-Upload gescheitert – Stacks in GlitchTip bleiben auf dem Bündel."
  fi
else
  echo "→ Source-Map-Upload uebersprungen (SENTRY_AUTH_TOKEN/SENTRY_ORG/SENTRY_PROJECT nicht in .env)"
fi

# sw-manifest.js laeuft als root und schreibt public/sw-manifest.js neu, also
# NACH dem find-Pass oben. Ohne diese Zeile ist genau eine Datei im Baum
# root-owned, bis der naechste Deploy sie einsammelt — die Invariante "nach dem
# Deploy gehoert alles unter $INSTALL_DIR dem App-User" gilt sonst erst verzoegert.
chown "$OWNER:$OWNER" public/sw-manifest.js

if [ "$FLAVOUR" = "demo" ]; then
  # Units immer neu schreiben (Pfade/User/Port koennen sich aendern) — inkl.
  # Reset-Timer, der auf der Demo an die Stelle des Backup-Timers tritt.
  # shellcheck source=deploy/demo-units.sh
  . "$INSTALL_DIR/deploy/demo-units.sh"
  demo_install_units
else
  # Service-Unit immer aktualisieren (User, Pfade etc. können sich ändern)
  if [ -f "$INSTALL_DIR/deploy/schreibwerkstatt.service" ]; then
    cp "$INSTALL_DIR/deploy/schreibwerkstatt.service" /etc/systemd/system/
    systemctl daemon-reload
  fi

  # Backup-Service + Timer installieren / aktualisieren
  if [ -f "$INSTALL_DIR/deploy/schreibwerkstatt-backup.service" ]; then
    cp "$INSTALL_DIR/deploy/schreibwerkstatt-backup.service" /etc/systemd/system/
    cp "$INSTALL_DIR/deploy/schreibwerkstatt-backup.timer"   /etc/systemd/system/
    chmod +x "$INSTALL_DIR/deploy/backup.sh"
    systemctl daemon-reload
    systemctl enable --now schreibwerkstatt-backup.timer >/dev/null
  fi
fi

# Service starten oder neu starten
if systemctl is-enabled --quiet "$SERVICE" 2>/dev/null; then
  systemctl restart "$SERVICE"
else
  systemctl enable "$SERVICE"
  systemctl start "$SERVICE"
fi

# Health-Check: der Prozess muss HTTP beantworten, nicht nur "active" sein.
# `systemctl is-active` ist direkt nach dem Restart auch fuer einen Prozess
# gruen, der eine Sekunde spaeter beim Boot (Migration, fehlende Dependency)
# abstuerzt — Restart=always macht daraus sonst eine stille Crash-Schleife.
# /config ohne Session antwortet 401 (Auth-Guard), sobald Express steht; das
# ist derselbe Vertrag wie scripts/boot-smoke.js in der CI. Timeout
# grosszuegig, weil DB-Migrationen beim Boot laufen.
HEALTH_URL="http://127.0.0.1:${PORT}/config"
HEALTH_TIMEOUT="${SW_HEALTH_TIMEOUT:-30}"
health_code=000
for _ in $(seq 1 "$HEALTH_TIMEOUT"); do
  health_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$HEALTH_URL" || true)
  [ "$health_code" = "401" ] && break
  sleep 1
done

if [ "$health_code" = "401" ] && systemctl is-active --quiet "$SERVICE"; then
  echo "✓ $(date '+%Y-%m-%d %H:%M:%S') – deployed & running ($HEALTH_URL → 401)"
else
  echo "✗ Service antwortet nicht wie erwartet: $HEALTH_URL → HTTP $health_code nach ${HEALTH_TIMEOUT}s (erwartet 401)"
  systemctl status "$SERVICE" --no-pager || true
  journalctl -u "$SERVICE" -n 40 --no-pager || true
  exit 1
fi
