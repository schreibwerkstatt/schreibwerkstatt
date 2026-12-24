'use strict';
// SQL-Konstante fuer ISO-8601-Timestamp mit Z-Suffix. Ersetzt `datetime('now')`
// in INSERT/UPDATE-Statements: `datetime('now')` liefert "YYYY-MM-DD HH:MM:SS"
// (UTC ohne TZ-Marker), JS `new Date("...")` parsed das als lokale Browser-Zeit
// statt UTC und `toLocaleString({ timeZone: appTimezone })` zeigt dann die
// UTC-Uhrzeit unter dem app.timezone-Label. ISO+Z parsed JS unmissverstaendlich
// als UTC und der Display-Formatter konvertiert korrekt in app.timezone.

const NOW_ISO_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

// DB-Zeitstempel → ms seit Epoche, oder null. Liest ISO+Z und das Alt-Format
// 'YYYY-MM-DD HH:MM:SS' (datetime('now'), UTC ohne Z) gleich.
function dbTsMs(s) {
  if (!s) return null;
  const str = String(s);
  const ms = Date.parse(/[TZ]/.test(str) ? str : `${str.replace(' ', 'T')}Z`);
  return Number.isFinite(ms) ? ms : null;
}

module.exports = { NOW_ISO_SQL, dbTsMs };
