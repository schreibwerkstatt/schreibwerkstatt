'use strict';
// Server-Logik fuer das kontoweite DB-Backup (Admin-Console). Die gesamte
// App-State liegt in einer einzigen SQLite-Datei (Buecher/Seiten/User/ACLs/
// Figuren/Chats/Reviews/Caches/Settings + alle BLOBs: Cover, Chat-/Seiten-Bilder,
// Fonts). Ein physischer Snapshot ist damit ein vollstaendiges Backup — kein
// Tabellen-fuer-Tabelle-Serialisieren noetig.
//
// - createSnapshotFile(): konsistenter `VACUUM INTO`-Snapshot der Live-DB in eine
//   Temp-Datei NEBEN der DB (gleiches Filesystem → kein EXDEV beim spaeteren
//   Streamen); der Aufrufer gzippt + streamt + loescht.
// - stageRestore(buffer): validiert einen Upload (gzip ODER rohes SQLite),
//   prueft integrity_check/foreign_key_check/schema_version und legt ihn als
//   `<DB_FILE>.restore-pending` ab. Der eigentliche Swap passiert beim naechsten
//   Boot (db/apply-pending-restore.js) nach einem App-Neustart.
// - discardPendingRestore(): verwirft einen vorgemerkten Restore wieder — sonst
//   spielte der naechste Neustart (auch ein ungeplanter) das Backup ein.
// - prepareSnapshot()/takeSnapshot(): zweistufiger Download. Der Snapshot
//   entsteht in einem POST, dessen Fehler die Karte als JSON zeigen kann; der
//   eigentliche Download holt die fertige Datei per Einmal-Token ab und muss
//   nichts mehr pruefen, was scheitern koennte.

const fs = require('fs');
const crypto = require('crypto');
const { db, DB_FILE } = require('../db/connection');
const { PENDING_SUFFIX } = require('../db/apply-pending-restore');
const { RestoreError } = require('./db-backup-files');
const { runTask } = require('./worker-task');

// Kennung dieses Prozesses. Die Karte merkt sie sich vor dem Neustart und
// erkennt am Wechsel, dass der neue Prozess antwortet (die Sitzung ist nach dem
// Swap meist weg — ein 200 allein sagt nichts).
const BOOT_ID = `${process.pid}-${Date.now().toString(36)}`;

function currentSchemaVersion() {
  try { return db.prepare('SELECT version FROM schema_version').get()?.version ?? null; }
  catch { return null; }
}

// Groessen-/Versions-Info fuer die Karte (inkl. -wal fuer eine realistische Zahl).
function backupInfo() {
  let bytes = 0;
  try { bytes += fs.statSync(DB_FILE).size; } catch { /* neue Installation */ }
  try { bytes += fs.statSync(DB_FILE + '-wal').size; } catch { /* kein WAL */ }
  const pending = pendingRestoreInfo();
  return {
    bytes,
    schemaVersion: currentSchemaVersion(),
    hasPending: !!pending,
    pending,
    bootId: BOOT_ID,
  };
}

function hasPendingRestore() {
  try { return fs.existsSync(DB_FILE + PENDING_SUFFIX); } catch { return false; }
}

// Groesse + Zeitpunkt des vorgemerkten Restores, `null` ohne Vormerkung.
function pendingRestoreInfo() {
  try {
    const st = fs.statSync(DB_FILE + PENDING_SUFFIX);
    return { bytes: st.size, stagedAt: st.mtime.toISOString() };
  } catch { return null; }
}

// Verwirft einen vorgemerkten Restore (samt halbfertiger Staging-Datei).
// Rueckgabe: true, wenn eine Vormerkung da war.
function discardPendingRestore() {
  const had = hasPendingRestore();
  fs.rmSync(DB_FILE + PENDING_SUFFIX, { force: true });
  fs.rmSync(`${DB_FILE}.restore-staging`, { force: true });
  fs.rmSync(`${DB_FILE}.restore-upload`, { force: true });
  return had;
}

// Konsistenter Snapshot der Live-DB. Temp-Datei liegt neben der DB (gleiches FS).
// Rueckgabe: Pfad der Snapshot-Datei; Aufrufer ist fuer das Loeschen zustaendig.
// Kopieren und Pruefen laufen im Worker (lib/db-backup-files.js), der Server
// antwortet dabei weiter.
async function createSnapshotFile() {
  const tmp = `${DB_FILE}.backup-tmp-${process.pid}-${Date.now()}`;
  try { await runTask('dbSnapshot', [DB_FILE, tmp]); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  return tmp;
}

// ── Zweistufiger Download ────────────────────────────────────────────────────
// Vorbereitete Snapshots: Token → { file, email, at }. Ein Token gilt einmal und
// SNAPSHOT_TTL_MS lang; nicht abgeholte Dateien raeumt der Sweep weg.
const SNAPSHOT_TTL_MS = 10 * 60 * 1000;
const _prepared = new Map();

function _sweepPrepared(now = Date.now()) {
  for (const [token, p] of _prepared) {
    if (now - p.at < SNAPSHOT_TTL_MS) continue;
    _prepared.delete(token);
    try { fs.rmSync(p.file, { force: true }); } catch { /* ignore */ }
  }
}

async function prepareSnapshot(email) {
  _sweepPrepared();
  const file = await createSnapshotFile();
  const token = crypto.randomBytes(18).toString('base64url');
  _prepared.set(token, { file, email: email || null, at: Date.now() });
  const sweep = setTimeout(() => _sweepPrepared(), SNAPSHOT_TTL_MS + 1000);
  sweep.unref?.();
  return { token, bytes: fs.statSync(file).size };
}

// Liefert den Pfad des vorbereiteten Snapshots und verbraucht das Token. Nur
// derselbe Admin, der ihn angelegt hat, darf ihn abholen.
function takeSnapshot(token, email) {
  _sweepPrepared();
  const p = _prepared.get(String(token || ''));
  if (!p || (p.email && p.email !== (email || null))) return null;
  _prepared.delete(token);
  return fs.existsSync(p.file) ? p.file : null;
}

// Validiert + staged einen Upload. `buffer` = rohe Bytes (gzip oder SQLite).
// Wirft RestoreError bzw. einen Fehler mit seinem `.code` bei ungueltigem Upload.
// Bei Erfolg: { schemaVersion, bytes }. Ein Upload nach dem anderen — alle
// arbeiten auf derselben Staging-Datei.
let _staging = null;
async function stageRestore(buffer) {
  if (_staging) throw new RestoreError('RESTORE_BUSY', 'Ein anderer Restore-Upload wird gerade geprueft.');
  _staging = _stageRestore(buffer);
  try { return await _staging; } finally { _staging = null; }
}

async function _stageRestore(buffer) {
  // Neben der DB (gleiches FS → atomarer rename spaeter).
  const upload = `${DB_FILE}.restore-upload`;
  const staging = `${DB_FILE}.restore-staging`;
  let info;
  try {
    await fs.promises.writeFile(upload, buffer);
    info = await runTask('dbCheckUpload', [upload, staging]);
  } finally {
    fs.rmSync(upload, { force: true });
  }
  const uploadedVersion = info.schemaVersion;

  // Downgrade-Schutz: eine neuere Schema-Version laesst sich nicht auf aeltere
  // App-Version zurueckspielen (Migrationen sind nur vorwaerts).
  const running = currentSchemaVersion();
  if (running != null && uploadedVersion > running) {
    fs.rmSync(staging, { force: true });
    throw new RestoreError('SCHEMA_TOO_NEW',
      `Backup-Schema ${uploadedVersion} ist neuer als die laufende App (${running}). Zuerst App aktualisieren.`);
  }

  const pending = DB_FILE + PENDING_SUFFIX;
  fs.rmSync(pending, { force: true });
  fs.renameSync(staging, pending);
  return info;
}

module.exports = {
  backupInfo,
  hasPendingRestore,
  discardPendingRestore,
  createSnapshotFile,
  prepareSnapshot,
  takeSnapshot,
  stageRestore,
  RestoreError,
};
