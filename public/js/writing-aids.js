// Schreibhilfen des Notebook-Editors: globale Einstellung + Übersteuerung je
// Buch zusammenführen (Regel: shared/writing-aids.js, Ablage: book_shelf.writing_aids,
// Route: /me/books/:id/writing-aids).
//
// Store-Felder (Alpine.store('shell')):
//   nameAutocompleteGlobal / styleMarksGlobal — die Benutzereinstellungen
//     (/config → userSettings, PATCH /me/settings). Nur hier und in den
//     Benutzereinstellungen geschrieben.
//   writingAids — Übersteuerung des offenen Buchs (normalisiert, {} = keine).
//   styleRepeatIgnore — Ignorier-Liste der Wortwiederholung im offenen Buch
//     (Grundformen); ergänzt die Stilmarkierungen, übersteuert nichts.
//   nameAutocomplete / styleMarks — die WIRKSAMEN Werte im offenen Buch. Alle
//     Konsumenten (Namen vervollständigen, Stilmarkierungen, Lesbarkeit je
//     Absatz, Werkzeugleiste) lesen nur diese; gesetzt ausschliesslich von
//     applyWritingAids().
//
// Beim Buchwechsel lädt startWritingAidsSync() die Übersteuerung des neuen
// Buchs; bis sie da ist (oder offline) gilt die globale Einstellung.

import { fetchJson, sendJson } from './utils/net.js';
import { normalizeStyleMarkPrefs } from './shared/style-analysis.js';
import { normalizeWritingAids, resolveWritingAids, withRepeatIgnore } from './shared/writing-aids.js';

const _shell = () => window.Alpine?.store('shell');
const _nav = () => window.Alpine?.store('nav');

// Zuletzt geladene Übersteuerung je Buch: ein Rückwechsel zeigt sofort den
// richtigen Stand statt kurz die globale Einstellung.
const _cache = new Map();
let _loadSeq = 0;

/** Wirksame Werte aus global + Buch neu setzen. */
export function applyWritingAids() {
  const shell = _shell();
  if (!shell) return;
  const eff = resolveWritingAids(
    { nameAutocomplete: shell.nameAutocompleteGlobal, styleMarks: shell.styleMarksGlobal },
    shell.writingAids,
  );
  shell.nameAutocomplete = eff.nameAutocomplete;
  shell.styleMarks = eff.styleMarks;
  shell.styleRepeatIgnore = eff.repeatIgnore;
}

/** Benutzereinstellungen übernehmen (Boot, Profil-Speichern, Werkzeugleiste).
 *  Nur übergebene Felder ändern sich. */
export function setGlobalWritingPrefs({ nameAutocomplete, styleMarks } = {}) {
  const shell = _shell();
  if (!shell) return;
  if (nameAutocomplete !== undefined) shell.nameAutocompleteGlobal = nameAutocomplete === true;
  if (styleMarks !== undefined) shell.styleMarksGlobal = normalizeStyleMarkPrefs(styleMarks);
  applyWritingAids();
}

function _setBookAids(bookId, aids) {
  const norm = normalizeWritingAids(aids);
  _cache.set(String(bookId), norm);
  const shell = _shell();
  if (shell && String(_nav()?.selectedBookId ?? '') === String(bookId)) {
    shell.writingAids = norm;
    applyWritingAids();
  }
  return norm;
}

/** Übersteuerung eines Buchs laden und, wenn es noch offen ist, anwenden. */
export async function loadBookWritingAids(bookId) {
  const shell = _shell();
  if (!shell) return;
  const seq = ++_loadSeq;
  if (!bookId) {
    shell.writingAids = {};
    applyWritingAids();
    return;
  }
  shell.writingAids = _cache.get(String(bookId)) || {};
  applyWritingAids();
  try {
    const data = await fetchJson(`/me/books/${encodeURIComponent(bookId)}/writing-aids`);
    if (seq !== _loadSeq) return;
    _setBookAids(bookId, data?.writing_aids);
  } catch (e) {
    // Offline oder Fehler: der letzte bekannte Stand (bzw. global) bleibt.
    console.warn('[writing-aids] Laden fehlgeschlagen:', e?.message || e);
  }
}

/** Übersteuerung eines Buchs speichern (ganzer Stand). Liefert den
 *  gespeicherten, normalisierten Stand; wirft bei Fehler. */
export async function saveBookWritingAids(bookId, aids) {
  const norm = normalizeWritingAids(aids);
  const data = await sendJson(`/me/books/${encodeURIComponent(bookId)}/writing-aids`, 'PUT', {
    writing_aids: Object.keys(norm).length ? norm : null,
  });
  return _setBookAids(bookId, data?.writing_aids);
}

/** Vom Server gelesenen Stand eines Buchs übernehmen (z. B. aus dem Reiter
 *  «Schreibhilfen» der Bucheinstellungen): Cache, und ist das Buch offen, die
 *  wirksamen Werte. Liefert den normalisierten Stand. */
export function rememberBookWritingAids(bookId, aids) {
  return _setBookAids(bookId, aids);
}

/** Zuletzt vom Server gelesener oder gespeicherter Stand eines Buchs, sonst
 *  `undefined` (unbekannt). */
export function knownBookWritingAids(bookId) {
  return _cache.get(String(bookId));
}

/** Grundform `key` in einem Buch als Wiederholung ignorieren (`ignored`) oder
 *  wieder markieren. Aufgesetzt wird auf `aids` (ganzer Stand des Buchs), sonst
 *  auf den bekannten Stand (Cache: vom Server gelesen oder gespeichert), sonst
 *  auf den des Servers — nie auf `{}`. Auch nicht auf `shell.writingAids`: das
 *  ist `{}`, solange die Übersteuerung des frisch geöffneten Buchs noch lädt,
 *  und löschte dann die übrigen Einstellungen des Buchs. Wirft bei Fehler. */
export async function setRepeatIgnored(bookId, key, ignored = true, aids = null) {
  let base = aids || _cache.get(String(bookId));
  if (!base) {
    const data = await fetchJson(`/me/books/${encodeURIComponent(bookId)}/writing-aids`);
    base = data?.writing_aids || {};
  }
  return saveBookWritingAids(bookId, withRepeatIgnore(base, key, ignored));
}

/** Übersteuert das offene Buch diesen Schlüssel ('nameAutocomplete' |
 *  'readability' | 'styleMarks')? */
export function bookOverrides(key) {
  return Object.prototype.hasOwnProperty.call(_shell()?.writingAids || {}, key);
}

/** Buchwechsel beobachten (einmal nach dem Boot aufrufen). */
export function startWritingAidsSync() {
  const A = window.Alpine;
  if (!A || startWritingAidsSync._on) return;
  startWritingAidsSync._on = true;
  let last;
  A.effect(() => {
    const id = _nav()?.selectedBookId ?? null;
    if (id === last) return;
    last = id;
    queueMicrotask(() => loadBookWritingAids(id));
  });
}
