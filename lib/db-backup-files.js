'use strict';
// Datei-Arbeit des DB-Backups (lib/db-backup.js), ohne die laufende DB-Verbindung:
// läuft im Worker (lib/worker-task/tasks.js), weil Kopieren, Entpacken und Prüfen
// einer Datenbank Sekunden am Stück dauern.

const fs = require('node:fs');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const Database = require('better-sqlite3');

const GZIP_MAGIC = [0x1f, 0x8b];
const SQLITE_HEADER = 'SQLite format 3';

class RestoreError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Konsistenter Snapshot von `dbFile` in `target`. Eigene Verbindung: der Server
 *  liest und schreibt währenddessen weiter (WAL). */
function writeSnapshot(dbFile, target) {
  fs.rmSync(target, { force: true });
  const src = new Database(dbFile, { readonly: true, timeout: 10000 });
  try { src.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`); }
  finally { src.close(); }
  return { bytes: fs.statSync(target).size };
}

function _head(file, n) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(n);
    return buf.subarray(0, fs.readSync(fd, buf, 0, n, 0));
  } finally { fs.closeSync(fd); }
}

/** Upload (gzip oder rohes SQLite) nach `staging` entpacken und prüfen.
 *  → { schemaVersion, bytes }, sonst RestoreError. */
async function unpackAndCheck(upload, staging) {
  fs.rmSync(staging, { force: true });
  const magic = _head(upload, 2);
  if (magic.length === 2 && magic[0] === GZIP_MAGIC[0] && magic[1] === GZIP_MAGIC[1]) {
    try { await pipeline(fs.createReadStream(upload), zlib.createGunzip(), fs.createWriteStream(staging)); }
    catch (e) {
      fs.rmSync(staging, { force: true });
      throw new RestoreError('BAD_GZIP', `Gzip-Entpacken fehlgeschlagen: ${e.message}`);
    }
  } else {
    fs.renameSync(upload, staging);
  }
  try {
    const bytes = fs.statSync(staging).size;
    if (bytes < 16 || _head(staging, SQLITE_HEADER.length).toString('latin1') !== SQLITE_HEADER) {
      throw new RestoreError('NOT_SQLITE', 'Datei ist keine SQLite-Datenbank.');
    }
    const check = new Database(staging, { readonly: true });
    try {
      const integ = check.pragma('integrity_check', { simple: true });
      if (integ !== 'ok') throw new RestoreError('INTEGRITY', `integrity_check: ${integ}`);
      const fk = check.pragma('foreign_key_check');
      if (fk.length) throw new RestoreError('FK', `foreign_key_check meldet ${fk.length} Verstoesse.`);
      const schemaVersion = check.prepare('SELECT version FROM schema_version').get()?.version ?? null;
      if (schemaVersion == null) throw new RestoreError('NO_SCHEMA', 'Keine schema_version in der Datei.');
      return { schemaVersion, bytes };
    } finally { check.close(); }
  } catch (e) {
    fs.rmSync(staging, { force: true });
    if (e instanceof RestoreError) throw e;
    throw new RestoreError('OPEN_FAILED', `Datei nicht lesbar: ${e.message}`);
  }
}

module.exports = { writeSnapshot, unpackAndCheck, RestoreError };
