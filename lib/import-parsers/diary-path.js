'use strict';

// Pfad- und Datums-Helfer des Ordner-Imports (Tagebuch-ZIP). Rein, ohne IO:
// routes/jobs/folder-import.js ruft sie pro Archiv-Eintrag.

const { isValidIsoDate } = require('./date-detect');
const { parseMonthToken, monthNames, monthFromChapterName } = require('../../public/js/shared/month-name.js');

// Ein Ordner mit vier Ziffern ist nur dann ein Jahr, wenn es ein plausibles
// ist — sonst wird «0001» oder «9999» zum Jahreskapitel.
const MIN_YEAR = 1800;
function isPlausibleYear(y) {
  return Number.isInteger(y) && y >= MIN_YEAR && y <= new Date().getUTCFullYear() + 1;
}

const _pad = (n) => String(n).padStart(2, '0');

/**
 * Archiv-Pfad → { year, monthRaw, month, file, fullPath } oder null.
 * Akzeptiert `<YYYY>/<Monat>/<Datei>` und `<YYYY>/<Datei>` (Tagebuch nur nach
 * Jahren abgelegt — Monat/Tag kommen dann aus Dateiname, Inhalt oder mtime).
 * Davor darf beliebig viel stehen (`Tagebuch/2020/…`). Mac-Resource-Forks und
 * versteckte Dateien fallen weg.
 */
function parseDiaryPath(p) {
  const norm = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = norm.split('/');
  if (parts.length < 2) return null;
  if (parts.some(seg => seg.startsWith('._') || seg === '.DS_Store' || seg === '__MACOSX')) return null;
  const baseFile = parts[parts.length - 1];
  if (!baseFile || baseFile.startsWith('.')) return null;
  let yearIdx = -1;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (/^\d{4}$/.test(parts[i]) && isPlausibleYear(+parts[i])) { yearIdx = i; break; }
  }
  if (yearIdx < 0) return null;
  const rest = parts.slice(yearIdx + 1);
  const monthRaw = rest.length > 1 ? rest[0] : null;
  return {
    year: +parts[yearIdx],
    monthRaw,
    month: monthRaw ? parseMonthToken(monthRaw) : null,
    file: rest.length > 1 ? rest.slice(1).join('/') : rest[0],
    fullPath: parts.slice(yearIdx).join('/'),
  };
}

/**
 * Datum aus dem Aenderungsdatum eines ZIP-Eintrags. Das Pfad-Jahr ist immer
 * fuehrend (Ordnung des Users schlaegt Dateisystem-Metadaten).
 *   - Pfad-Monat bekannt: die mtime zaehlt nur, wenn Jahr UND Monat zum Pfad
 *     passen — sonst ist sie ein spaeteres Bearbeiten oder Umpacken, und ihr
 *     Tag hat mit dem Eintrag nichts zu tun.
 *   - Pfad-Monat fehlt: die mtime liefert Monat + Tag, das Jahr bleibt das des
 *     Pfads (sonst bliebe nur das synthetische YYYY-06-15).
 * `mtYear < 1990` ist der JSZip-Default fuer fehlende mtimes (1980-01-01).
 * @returns {string|null} ISO-Datum
 */
function dateFromMtime(date, year, month) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const mtYear = date.getUTCFullYear();
  if (mtYear < 1990) return null;
  const mtMonth = date.getUTCMonth() + 1;
  if (Number.isFinite(month) && (mtYear !== year || mtMonth !== month)) return null;
  const iso = `${year}-${_pad(mtMonth)}-${_pad(date.getUTCDate())}`;
  return isValidIsoDate(iso) ? iso : null;
}

/**
 * `n` Eintraege gleichmaessig ueber die (nach Pfad sortierte) Liste verteilt.
 * Die ersten n eines ZIP stammen meist aus demselben Monatsordner und sagen
 * wenig ueber den Rest des Archivs.
 */
function spreadSample(list, n) {
  const sorted = [...list].sort((a, b) => String(a.fullPath).localeCompare(String(b.fullPath)));
  if (sorted.length <= n) return sorted;
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(sorted[Math.floor((i * sorted.length) / n)]);
  return out;
}

module.exports = { parseDiaryPath, dateFromMtime, spreadSample, isPlausibleYear, monthNames, monthFromChapterName };
