// Handlungsverlauf im Prompt: die Inhaltsangaben je Abschnitt in Lesereihenfolge
// (Daten: lib/handlungsverlauf.js, docs/inhaltsangaben.md). Ein Baustein für alle
// Chats und für das Exposé — wer das Buch als Abfolge von Geschehen zeigen will,
// nimmt diese Funktionen statt einer eigenen Zeilenform.
//
// Kürzung: passt der Verlauf nicht in `maxChars`, fallen zuerst die Abschnitte weit
// weg vom Fokus-Abschnitt; ohne Fokus wird gleichmässig ausgedünnt (jeder zweite,
// dann jeder vierte …), damit Anfang, Mitte und Ende des Buchs sichtbar bleiben.
// Was fehlt, steht im Kopf — das Modell soll eine Lücke nicht für Handlung halten.

const STALE = '(veraltet) ';

/** Rang beim Ausdünnen ohne Fokus: kleiner = wichtiger. 0 zuerst, dann Vielfache
 *  grosser Zweierpotenzen — so bleibt bei jedem Deckel ein gleichmässiges Raster. */
function _spreadRank(i) {
  if (i === 0) return -1e9;
  let tz = 0;
  while (((i >> tz) & 1) === 0 && tz < 30) tz++;
  return -tz * 1e6 + i;
}

/**
 * Fenster um den Fokus-Abschnitt: `before` Abschnitte davor, `after` danach (nur
 * Abschnitte mit Angabe zählen). Der Fokus selbst ist nicht enthalten.
 * @returns {{ vorher: object[], nachher: object[] }}
 */
export function handlungsverlaufNachbarn(verlauf, focusPageId, { before = 3, after = 2 } = {}) {
  const items = verlauf?.items || [];
  const idx = items.findIndex(it => it.page_id === focusPageId);
  if (idx < 0) return { vorher: [], nachher: [] };
  const vorher = [];
  for (let i = idx - 1; i >= 0 && vorher.length < before; i--) if (items[i].inhalt) vorher.unshift(items[i]);
  const nachher = [];
  for (let i = idx + 1; i < items.length && nachher.length < after; i++) if (items[i].inhalt) nachher.push(items[i]);
  return { vorher, nachher };
}

function _itemLine(it, withIds) {
  return `- «${it.page_name}»${withIds ? ` [${it.page_id}]` : ''}: ${it.stale ? STALE : ''}${it.inhalt}`;
}

/**
 * Zeilen des Verlaufs (ohne Kopf), gruppiert nach Kapitelpfad, bis `maxChars`.
 * @param {Array} items   Einträge aus lib/handlungsverlauf.js (nur die mit `inhalt` werden gezeigt)
 * @param {{ maxChars?: number, focusPageId?: number|null, withIds?: boolean }} opts
 *   `withIds: false` lässt die Abschnitts-ID weg (Prompts ohne Werkzeuge, die sie nicht brauchen).
 * @returns {{ lines: string[], shown: number, dropped: number }}
 */
export function formatHandlungsverlauf(items, { maxChars = 8000, focusPageId = null, withIds = true } = {}) {
  const list = (items || []).filter(it => it && it.inhalt);
  if (!list.length) return { lines: [], shown: 0, dropped: 0 };
  const focusIdx = focusPageId != null ? list.findIndex(it => it.page_id === focusPageId) : -1;
  const rank = focusIdx >= 0 ? (i) => Math.abs(i - focusIdx) * 2 + (i < focusIdx ? 0 : 1) : _spreadRank;

  const header = (it) => (it.path?.length ? `[${it.path.join(' › ')}]` : '[ohne Kapitel]');
  const lines = list.map(it => _itemLine(it, withIds));
  const order = list.map((_, i) => i).sort((a, b) => rank(a) - rank(b));
  const keep = new Set();
  const headersUsed = new Set();
  let used = 0;
  for (const i of order) {
    const h = header(list[i]);
    const cost = lines[i].length + 1 + (headersUsed.has(h) ? 0 : h.length + 1);
    if (used + cost > maxChars) continue;
    keep.add(i);
    headersUsed.add(h);
    used += cost;
  }

  const out = [];
  let lastHeader = null;
  for (let i = 0; i < list.length; i++) {
    if (!keep.has(i)) continue;
    const h = header(list[i]);
    if (h !== lastHeader) { out.push(h); lastHeader = h; }
    out.push(lines[i]);
  }
  return { lines: out, shown: keep.size, dropped: list.length - keep.size };
}

/**
 * Block «Handlungsverlauf» samt Kopf und Leerzeile; [] = keine Angaben vorhanden.
 * @param {{ items, total, missing, stale }} verlauf  aus lib/handlungsverlauf.js
 * @param {{ maxChars?: number, focusPageId?: number|null, title?: string, withIds?: boolean }} opts
 */
export function buildHandlungsverlaufLines(verlauf, { maxChars = 8000, focusPageId = null, title = 'HANDLUNGSVERLAUF', withIds = true } = {}) {
  const { lines, shown, dropped } = formatHandlungsverlauf(verlauf?.items, { maxChars, focusPageId, withIds });
  if (!shown) return [];
  const notes = [];
  if (dropped) notes.push(`NUR ${shown} von ${shown + dropped} Angaben aufgeführt — ${focusPageId != null ? 'die nächstgelegenen zuerst' : 'gleichmässig ausgedünnt'}`);
  if (verlauf?.missing) notes.push(`${verlauf.missing} Abschnitte ohne Angabe (leer oder noch nicht zusammengefasst) fehlen`);
  return [
    `=== ${title} (Inhaltsangabe je Abschnitt, Lesereihenfolge) ===`,
    '(Verdichtung, kein Beleg: zitiere und belege aus dem Text selbst. «(veraltet)» = Abschnitt seither geändert.'
      + (notes.length ? ` ${notes.join('; ')}.)` : ')'),
    ...lines,
    '',
  ];
}

/**
 * Nachbar-Block (Abschnitts-Chat, Recherche-Chat): was direkt vor und nach dem
 * Fokus-Abschnitt geschieht. [] = keine Nachbarn mit Angabe.
 */
export function buildNachbarVerlaufLines(verlauf, focusPageId, { before = 3, after = 2, maxChars = 3000 } = {}) {
  const { vorher, nachher } = handlungsverlaufNachbarn(verlauf, focusPageId, { before, after });
  if (!vorher.length && !nachher.length) return [];
  const fmt = (arr) => formatHandlungsverlauf(arr, { maxChars: Math.floor(maxChars / 2) }).lines;
  return [
    '=== UMFELD DES ABSCHNITTS (Inhaltsangaben der Nachbarn) ===',
    '(Verdichtung, kein Beleg — zitiere nur aus dem Text selbst. «(veraltet)» = seither geändert.)',
    ...(vorher.length ? ['Davor:', ...fmt(vorher)] : []),
    ...(nachher.length ? ['Danach:', ...fmt(nachher)] : []),
    '',
  ];
}
