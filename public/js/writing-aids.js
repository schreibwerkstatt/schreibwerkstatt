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
//   sectionHidden — im offenen Buch je Abschnitt ausgeblendete Stilprüfungen
//     ({ [pageId]: kind[] }, Tabelle page_style_hidden, nur für diesen User).
//     Was im offenen Abschnitt markiert wird, liefert sectionStyleMarks().
//   nameAutocomplete / styleMarks — die WIRKSAMEN Werte im offenen Buch. Alle
//     Konsumenten (Namen vervollständigen, Stilmarkierungen, Lesbarkeit je
//     Absatz, Werkzeugleiste) lesen nur diese; gesetzt ausschliesslich von
//     applyWritingAids().
//
// Beim Buchwechsel lädt startWritingAidsSync() die Übersteuerung des neuen
// Buchs; bis sie da ist (oder offline) gilt die globale Einstellung.

import { fetchJson, sendJson } from './utils/net.js';
import { EVT } from './events.js';
import { normalizeStyleMarkPrefs } from './shared/style-analysis.js';
import {
  normalizeWritingAids, resolveWritingAids, normalizeSectionHidden, stylePrefsInSection, SECTION_HIDE_ALL,
} from './shared/writing-aids.js';

const _shell = () => window.Alpine?.store('shell');
const _nav = () => window.Alpine?.store('nav');

// Zuletzt geladene Übersteuerung je Buch: ein Rückwechsel zeigt sofort den
// richtigen Stand statt kurz die globale Einstellung.
const _cache = new Map();
const _sectionCache = new Map();
let _sectionWrites = 0;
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

/** Offenen Editor neu prüfen lassen: der Server lässt zu ausgeschalteten
 *  Stilmarkierungen die gleichen LanguageTool-Hinweise weg
 *  (lib/languagetool-filter.js#mutedStyleKinds). Erst nach dem Speichern rufen. */
export function recheckSpelling() {
  window.dispatchEvent(new CustomEvent(EVT.LANGUAGETOOL_RECHECK));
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

function _setSectionHidden(bookId, map) {
  _sectionCache.set(String(bookId), map);
  const shell = _shell();
  if (shell && String(_nav()?.selectedBookId ?? '') === String(bookId)) shell.sectionHidden = map;
}

/** Im offenen Abschnitt ausgeblendete Prüfungen (shared/writing-aids.js#
 *  SECTION_HIDE_KINDS). */
export function hiddenInSection() {
  const id = window.__app?.currentPage?.id;
  return (id && _shell()?.sectionHidden?.[id]) || [];
}

/** Stilmarkierungen, wie sie im offenen Abschnitt gelten: `$store.shell.styleMarks`
 *  ohne das dort Ausgeblendete. Alles, was markiert, liest diesen Stand; die
 *  Schalter für alle Abschnitte lesen weiter den Store. */
export function sectionStyleMarks() {
  const prefs = _shell()?.styleMarks;
  return prefs ? stylePrefsInSection(prefs, hiddenInSection()) : prefs;
}

/** Eine Prüfung (oder alle) im offenen Abschnitt aus- oder wieder einblenden.
 *  Wirft bei Fehler. */
export async function setHiddenInSection(kind, hidden) {
  const bookId = _nav()?.selectedBookId;
  const pageId = window.__app?.currentPage?.id;
  if (!bookId || !pageId) return;
  _sectionWrites++;
  const data = await sendJson(
    `/me/books/${encodeURIComponent(bookId)}/sections/${encodeURIComponent(pageId)}/style-hidden`,
    'PATCH', { kind, hidden },
  );
  _sectionWrites++;
  const map = { ...(_sectionCache.get(String(bookId)) || {}) };
  const kinds = normalizeSectionHidden(data?.hidden);
  if (kinds.length) map[pageId] = kinds; else delete map[pageId];
  _setSectionHidden(bookId, map);
  recheckSpelling();
}

/** Ist die Prüfung im offenen Abschnitt ausgeblendet (einzeln oder mit allen)? */
export function isHiddenInSection(kind) {
  const h = hiddenInSection();
  return h.includes(SECTION_HIDE_ALL) || h.includes(kind);
}

/** Übersteuerung eines Buchs laden und, wenn es noch offen ist, anwenden. */
export async function loadBookWritingAids(bookId) {
  const shell = _shell();
  if (!shell) return;
  const seq = ++_loadSeq;
  if (!bookId) {
    shell.writingAids = {};
    shell.sectionHidden = {};
    applyWritingAids();
    return;
  }
  shell.writingAids = _cache.get(String(bookId)) || {};
  shell.sectionHidden = _sectionCache.get(String(bookId)) || {};
  applyWritingAids();
  const writes = _sectionWrites;
  try {
    const data = await fetchJson(`/me/books/${encodeURIComponent(bookId)}/writing-aids`);
    // Unterwegs aus- oder eingeblendet: die Antwort trägt evtl. den Stand davor.
    if (writes === _sectionWrites) _setSectionHidden(bookId, data?.section_hidden || {});
    else if (seq === _loadSeq) return loadBookWritingAids(bookId);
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
    if (patch?.set && 'styleMarks' in patch.set) recheckSpelling();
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
