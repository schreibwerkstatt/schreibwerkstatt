// Tagesdatum eines Tagebuch-Eintrags aus dem Abschnittsnamen (`YYYY-MM-DD`,
// optional mit Thema dahinter). SSoT aller tagesgenauen Tagebuch-Ansichten im
// Browser: Seitenbaum-Kalender, Eintrag-Navigation, «An diesem Tag», Zeitraum-Suche
// und die Overview-Kacheln «Lücken & Konsistenz» / «Wochentag-Rhythmus».
//
// Bewusst strenger als der serverseitige `parseDatum` (Rückblick + Coverage):
// diese Ansichten brauchen einen Kalendertag, ein «2020-03 Thema» hat keinen.
// Neue Einträge (Kalender, Kontextmenü, Ordner-Import) tragen immer diese Form.

const DIARY_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})\b/;

/** 'YYYY-MM-DD' oder null. */
export function diaryDayKey(name) {
  const m = DIARY_DATE_RE.exec(name || '');
  if (!m) return null;
  // Nur echte Kalendertage: ein «2025-02-30» erschiene sonst in Monatszählung
  // und Listen, aber nie im Raster, das nur existierende Tage erzeugt.
  const y = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  const d = new Date(Date.UTC(y, month - 1, day));
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/**
 * Stelle in einer Geschwisterliste, an die `key` chronologisch gehört: hinter den
 * letzten Eintrag, der nicht später liegt, sonst vor den ersten späteren, sonst
 * ans Ende. `keys` in Listenreihenfolge, `null` = Eintrag ohne Datum. Ein Ort für
 * den Seitenbaum im Browser und die Reihenfolge am Server (`by_date`,
 * lib/content-store/append-tree.js liest dieses Modul per require).
 */
export function dateInsertIndex(keys, key) {
  let firstLater = -1;
  let lastNotLater = -1;
  keys.forEach((k, i) => {
    if (k == null) return;
    if (k <= key) lastNotLater = i;
    else if (firstLater < 0) firstLater = i;
  });
  if (lastNotLater >= 0) return lastNotLater + 1;
  return firstLater >= 0 ? firstLater : keys.length;
}
