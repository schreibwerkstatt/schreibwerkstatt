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
import { normalizeWritingAids, resolveWritingAids } from './shared/writing-aids.js';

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

let _writes = Promise.resolve();

/** Teil-Änderung an der Übersteuerung eines Buchs speichern
 *  (shared/writing-aids.js#patchWritingAids; der Server ergänzt seinen Stand).
 *  Nacheinander, damit die letzte Antwort den neuesten Stand trägt. Liefert den
 *  gespeicherten, normalisierten Stand; wirft bei Fehler. */
export function patchBookWritingAids(bookId, patch) {
  const run = async () => {
    const data = await sendJson(`/me/books/${encodeURIComponent(bookId)}/writing-aids`, 'PATCH', patch);
    // Ein noch laufendes Laden desselben Buchs trüge den Stand davor.
    if (String(_nav()?.selectedBookId ?? '') === String(bookId)) _loadSeq++;
    return _setBookAids(bookId, data?.writing_aids);
  };
  const p = _writes.then(run);
  _writes = p.catch(() => {});
  return p;
}

/** Vom Server gelesenen Stand eines Buchs übernehmen (z. B. aus dem Reiter
 *  «Schreibhilfen» der Bucheinstellungen): Cache, und ist das Buch offen, die
 *  wirksamen Werte. Liefert den normalisierten Stand. */
export function rememberBookWritingAids(bookId, aids) {
  return _setBookAids(bookId, aids);
}

/** Grundform `word` in einem Buch als Wiederholung ignorieren (`ignored`) oder
 *  wieder markieren. Wirft bei Fehler. */
export function setRepeatIgnored(bookId, word, ignored = true) {
  return patchBookWritingAids(bookId, { repeatIgnore: { word, ignored } });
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
