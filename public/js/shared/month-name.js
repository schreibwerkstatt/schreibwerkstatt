// Monatsnamen DE/EN: Erkennung (Ordner-, Datei-, Kapitelnamen) und Anzeige der
// Monats-Unterkapitel eines Tagebuchs ("2020 November"). Ein Ort für Browser
// (Seitenbaum-Kalender, diary-calendar.js) und Server (Ordner-Import,
// lib/import-parsers/date-detect.js + diary-path.js lesen dieses Modul per
// require). Pur: kein DOM, kein Top-Level-await.

const MONTH_TOKENS = {
  januar: 1, jan: 1, jaenner: 1, janner: 1, january: 1,
  februar: 2, feb: 2, february: 2,
  maerz: 3, marz: 3, mar: 3, mrz: 3, march: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10, october: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12, december: 12,
};

const MONTH_NAMES_DE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MONTH_NAMES_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function _norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

/** Monat 1–12 aus einem Token ("März", "Nov", "November 2020", "03"), sonst null. */
export function parseMonthToken(token) {
  if (!token) return null;
  // Erst der ganze String (Schnellpfad), dann jede Teilkomponente —
  // "November 2020" findet so "November".
  const wholeNorm = _norm(token);
  if (MONTH_TOKENS[wholeNorm]) return MONTH_TOKENS[wholeNorm];
  for (const p of String(token).split(/[\s.,;:_\-/]+/).filter(Boolean)) {
    const t = _norm(p);
    if (MONTH_TOKENS[t]) return MONTH_TOKENS[t];
  }
  // Zahlen-Fallback nur bei rein numerischer Eingabe (sonst frisst "16" aus
  // "Persönliches 16" einen Monat).
  if (/^\d+$/.test(wholeNorm)) {
    const n = parseInt(wholeNorm, 10);
    if (n >= 1 && n <= 12) return n;
  }
  return null;
}

/**
 * Monat (1–12) aus dem Namen eines Monats-Unterkapitels, sonst null. Ein
 * führendes Jahr muss das des Eltern-Kapitels sein. Die Kapitel-Position zählt
 * bewusst nicht: sie läuft pro Geschwisterliste ab 1, jedes Unterkapitel sähe
 * sonst wie ein Monat aus.
 */
export function monthFromChapterName(name, parentYear) {
  const raw = String(name || '').trim();
  const m = /^(\d{4})\s+(.+)$/.exec(raw);
  if (m && Number(m[1]) !== Number(parentYear)) return null;
  return parseMonthToken(m ? m[2] : raw);
}

/** Monatsnamen in Buchsprache: 'en…' → englisch, sonst deutsch. */
export function monthNames(locale) {
  return String(locale || '').startsWith('en') ? MONTH_NAMES_EN : MONTH_NAMES_DE;
}
