// Namens-Autovervollständigung (Notebook-Editor): pure Präfix-Logik ohne DOM.
// Der DOM-Teil (Geister-Text am Caret, Tab/Esc) lebt in name-complete.js.
//
// Kandidaten je Figur: dieselben Namensformen wie das Entity-Linking
// (`buildFigureAliases`: Vollname, Kurzname, Vor-/Nachname, Vornamen-Präfix)
// plus die vom Autor bestätigten Aliasse (`aliases`, figure_aliases). Je Ort:
// Name plus bestätigte Aliasse (location_aliases). Ausgemusterte Einträge
// (`stale`) fallen weg — sie stehen nicht mehr im Text.
//
// Mehrdeutig (mehrere Namen mit demselben Präfix): vorgeschlagen wird nur das
// Stück, das ALLE Treffer gemeinsam haben, in Katalog-Schreibweise. Teilen sie
// nichts über das Getippte hinaus, gibt es keinen Vorschlag — Tab setzt so nie
// einen falschen Namen, Weitertippen macht den Treffer eindeutig.

import { buildFigureAliases, foldCase, isWordChar } from './entities.js';

/** Mindestlänge des getippten Präfixes. */
export const MIN_PREFIX = 3;

// Zeichen, die isWordChar als Wortteil zählt, die aber vorn kein Name sind:
// ein öffnendes Apostroph-Anführungszeichen oder ein Gedankenstrich-Rest.
const LEADING_NON_NAME = /^['’\-]+/;

function pushForm(out, seen, form) {
  const name = String(form || '').trim();
  if (name.length < MIN_PREFIX) return;
  if (seen.has(name)) return;
  seen.add(name);
  out.push({ key: foldCase(name), name });
}

/** Baut den sortierten Präfix-Index `[{ key, name }]` (key = gefaltete Form,
 *  aufsteigend sortiert, Namen dedupliziert). Pure. */
export function buildNameCompleteIndex(figuren, orte) {
  const out = [];
  const seen = new Set();
  for (const f of figuren || []) {
    if (!f?.name || f.stale) continue;
    for (const form of buildFigureAliases(f)) pushForm(out, seen, form);
    for (const alias of f.aliases || []) pushForm(out, seen, alias);
  }
  for (const o of orte || []) {
    if (!o?.name || o.stale) continue;
    pushForm(out, seen, o.name);
    for (const alias of o.aliases || []) pushForm(out, seen, alias);
  }
  out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return out;
}

// Index je Katalog-Stand. Die Loader reassignen die Arrays (nie pushen), eine
// neue Array-Identität ist darum ein neuer Stand.
const _byFiguren = new WeakMap();
const EMPTY = [];

/** Index zum aktuellen Katalog-Stand, einmal gebaut und gemerkt. */
export function nameCompleteIndexFor(figuren, orte) {
  const f = figuren || EMPTY;
  const o = orte || EMPTY;
  let byOrte = _byFiguren.get(f);
  if (!byOrte) { byOrte = new WeakMap(); _byFiguren.set(f, byOrte); }
  let idx = byOrte.get(o);
  if (!idx) { idx = buildNameCompleteIndex(f, o); byOrte.set(o, idx); }
  return idx;
}

function lowerBound(index, key) {
  let lo = 0;
  let hi = index.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (index[mid].key < key) lo = mid + 1; else hi = mid;
  }
  return lo;
}

const isLower = (ch) => ch !== ch.toUpperCase();
const isUpper = (ch) => ch !== ch.toLowerCase();

/** Vorschlag zum getippten Präfix: `{ text, suffix, matches }` oder null.
 *  `text` ist die einzusetzende Form in Katalog-Schreibweise (ersetzt das
 *  Getippte), `suffix` der Teil hinter dem Getippten (Geister-Text),
 *  `matches` die Zahl der passenden Namen. Ein klein begonnenes Wort passt nur
 *  auf klein geschriebene Namen («zwe» ist «zweite», nicht «Zweifamilienhaus»). Pure. */
export function suggestCompletion(index, prefix) {
  const typed = String(prefix || '');
  if (typed.length < MIN_PREFIX || !index?.length) return null;
  const key = foldCase(typed);
  // Faltung muss längenerhaltend sein, sonst stimmen die Offsets nicht.
  if (key.length !== typed.length) return null;
  const lowerTyped = isLower(typed[0]);
  let common = null;
  let matches = 0;
  for (let i = lowerBound(index, key); i < index.length; i++) {
    const e = index[i];
    if (!e.key.startsWith(key)) break;
    if (lowerTyped && isUpper(e.name[0])) continue;
    matches++;
    if (common === null) { common = e.name; continue; }
    let n = 0;
    const max = Math.min(common.length, e.name.length);
    while (n < max && common[n] === e.name[n]) n++;
    common = common.slice(0, n);
    if (common.length <= typed.length) return null;
  }
  if (common === null || common.length <= typed.length) return null;
  // Gemeinsames Stück endet nie mitten im Leerraum («Anna » → «Anna»).
  const text = common.replace(/\s+$/, '');
  if (text.length <= typed.length) return null;
  return { text, suffix: text.slice(typed.length), matches };
}

/** Wort vor dem Caret im Text eines Text-Knotens: `{ start, word }` oder null.
 *  Null, wenn der Caret mitten in einem Wort steht (rechts ein Wortzeichen)
 *  oder vor ihm kein Wort endet. Führende Apostrophe/Bindestriche gehören
 *  nicht zum Namen (‹’Lea› → ‹Lea›). Pure. */
export function wordBeforeCaret(text, offset) {
  const s = String(text || '');
  if (offset < 0 || offset > s.length) return null;
  if (isWordChar(s[offset])) return null;
  let start = offset;
  while (start > 0 && isWordChar(s[start - 1])) start--;
  if (start === offset) return null;
  const raw = s.slice(start, offset);
  const lead = raw.match(LEADING_NON_NAME)?.[0].length || 0;
  const word = raw.slice(lead);
  if (!word) return null;
  return { start: start + lead, word };
}
