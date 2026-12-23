// Alpine.store('druckreife') — Ergebnis von `GET /druckreife/:book_id`, geteilt
// zwischen der Karte «Druckreife» und dem Streifen in PDF-, EPUB-, Word-Export
// und Einreichungen (docs/druckreife.md). Ein Store statt Kartenstate, weil vier
// fremde Karten dieselbe Antwort lesen und sie sonst je einmal holten.
//
// Kein Root-Proxy: Karte und Streifen lesen `$store.druckreife.*` bzw.
// `Alpine.store('druckreife')`; geschrieben wird nur über `loadDruckreife`.
//
// Feld-Bedeutung:
//   bookId    — Buch, zu dem `data` gehört (Stale-Gate beim Buchwechsel).
//   target    — Prüfziel 'export' | 'submission' (lib/druckreife.js); der
//               Streifen in den Einreichungen prüft 'submission', die Export-
//               Karten 'export', die Karte das zuletzt gewählte.
//   data      — Server-Antwort { items, counts, scope, journalistic, target } oder null.
//   loadedAt  — Date.now() der letzten erfolgreichen Antwort.
//   loading   — Request läuft.
//   error     — übersetzte Fehlermeldung des letzten Versuchs oder ''.

import { fetchJson } from '../utils.js';
import { tFetchError } from '../i18n.js';

export function registerDruckreifeStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('druckreife', {
    bookId: null,
    target: 'export',
    data: null,
    loadedAt: 0,
    loading: false,
    error: '',
  });
}

// Laufender Request je Buch und Ziel: Karte und vier Streifen fragen beim
// Öffnen gleichzeitig, es geht trotzdem nur einer raus.
let _inflight = null;
let _inflightKey = null;

/** Lädt den Check für `bookId`, ausser eine Antwort ist jünger als `maxAgeMs`.
 *  `maxAgeMs: 0` erzwingt das Neuladen (Karte öffnen, Re-Klick). `target`
 *  wechselt das Prüfziel; ohne Angabe gilt das zuletzt gewählte. */
export async function loadDruckreife(bookId, { maxAgeMs = 0, target } = {}) {
  const store = window.Alpine?.store('druckreife');
  if (!store || !bookId) return null;
  const tgt = target || store.target || 'export';
  if (store.bookId !== bookId || store.target !== tgt) {
    store.bookId = bookId;
    store.target = tgt;
    store.data = null;
    store.loadedAt = 0;
    store.error = '';
  }
  if (maxAgeMs > 0 && store.data && Date.now() - store.loadedAt < maxAgeMs) return store.data;
  const key = `${bookId}:${tgt}`;
  if (_inflight && _inflightKey === key) return _inflight;
  store.loading = true;
  _inflightKey = key;
  const stillCurrent = () => store.bookId === bookId && store.target === tgt;
  _inflight = (async () => {
    try {
      const data = await fetchJson(`/druckreife/${bookId}?target=${tgt}`);
      if (!stillCurrent()) return null;
      store.data = data;
      store.loadedAt = Date.now();
      store.error = '';
      return data;
    } catch (e) {
      if (stillCurrent()) store.error = tFetchError(e);
      return null;
    } finally {
      if (_inflightKey === key) { _inflight = null; _inflightKey = null; }
      if (stillCurrent()) store.loading = false;
    }
  })();
  return _inflight;
}
