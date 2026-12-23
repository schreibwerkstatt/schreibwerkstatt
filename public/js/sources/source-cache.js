// Quellenliste eines Buchs — ein Fetch pro Buch, geteilt von allen Konsumenten
// im Notebook-Editor.
//
// Zwei Konsumenten, die dieselbe Liste brauchen und sie nie doppelt holen
// sollen: der Beleg-Picker im Edit-Modus (editor/notebook/toolbar/cite.js) und
// das Quellen-Popover in der Leseansicht (cards/editor-entities-card.js).
//
// Der Cache ist bewusst modulweit (nicht an einer Karte), weil er den Wechsel
// zwischen Lese- und Edit-Modus ueberleben soll. Invalidiert wird er von aussen:
// jeder Schreibweg auf die Quellen eines Buchs ruft `notifySourcesChanged` —
// Quellen-Karte (anlegen, aendern, zuordnen, loeschen, Import, Erkennung,
// PDF-Entwurf), Recherche → Quelle (Board und Recherche-Chat), Zitierstil,
// Lektorat-Beleg und der Live-Abgleich (Bereich `quellen`: anderer Tab, anderes
// Geraet, Browser-Erweiterung). Beide Konsumenten haengen `invalidateSourceCache`
// an das Event (und an `book:changed`).

import { makeBookCache } from '../repo/book-cache.js';
import { fetchJson } from '../utils/net.js';
import { EVT } from '../events.js';

// Archivierte Quellen kommen mit (`archived=1`): archivieren blendet eine
// Quelle nur aus dem Einfuegen aus, ihre Belege im Text bleiben gueltig und
// muessen im Popover aufloesen. Der Beleg-Picker filtert sie selbst.
//
// Dedup laufender Fetches + Schutz gegen `sources:changed` waehrend eines
// Fetches (dessen Antwort traegt den alten Stand) liegen in makeBookCache.
const _sources = makeBookCache(async (key) => {
  const list = await fetchJson(`/sources?book_id=${encodeURIComponent(key)}&archived=1`, {
    headers: { Accept: 'application/json' },
  });
  return Array.isArray(list) ? list : [];
});

export function invalidateSourceCache(bookId = null) {
  _sources.invalidate(bookId);
}

/** Quellen des Buchs inkl. archivierter (`GET /sources?book_id=&archived=1`). Wirft bei HTTP-Fehler — die
 *  Konsumenten entscheiden selbst, ob das ein Hinweis im Panel oder ein
 *  stiller Leerzustand ist. */
export function loadBookSources(bookId) {
  return _sources.load(bookId);
}

/** Quellen dieses Buchs haben sich geaendert → `EVT.SOURCES_CHANGED`. Der eine
 *  Weg, das Event zu senden; ohne `bookId` das gewaehlte Buch. */
export function notifySourcesChanged(bookId = window.Alpine?.store('nav')?.selectedBookId ?? null) {
  window.dispatchEvent(new CustomEvent(EVT.SOURCES_CHANGED, { detail: { bookId } }));
}
