// Nachgeladene Quellen der Wortwiederholung in den Live-Stilmarkierungen:
//
//   - Formenlexikon (Grundformen, ../../shared/lemma.js): ~880 KB, erst geladen,
//     wenn die Wiederholung für ein deutsches Buch läuft; danach im Vendor-Cache
//     des Service Workers. Bis es da ist (oder offline ohne Cache), vergleicht
//     die Wiederholung Wortformen — dieselbe Regel wie ohne Lexikon auf dem
//     Server. Ein Fehlschlag wird nach RETRY_MS erneut versucht.
//   - Benutzer-Wörterbuch (LanguageTool, GET /dictionary): grossgeschriebene
//     Einträge gelten als Namen (dieselbe Regel wie LanguageTool-Filter und
//     Lektorat, ../../shared/dictionary-forms.js#buildDictionary) und fallen samt
//     Genitiv aus der Wiederholung. Nur hier, nicht in der Heatmap: deren Werte
//     gelten für alle Nutzer eines Buchs, das Wörterbuch ist persönlich.
//     Ein Fehlschlag wird nicht gemerkt, sondern nach RETRY_MS erneut versucht.

import { Fsa, makeLookup } from '../../shared/morfologik.js';
import { createLemmatizer, LEXICON_DICT } from '../../shared/lemma.js';
import { makeRepetitionKey } from '../../shared/repetition-key.js';
import { buildDictionary } from '../../shared/dictionary-forms.js';
import { nameStopwords } from '../../shared/style-analysis.js';

const RETRY_MS = 60_000;

let _repKey = null;
let _repKeyLoading = null;
let _repKeyFailedAt = 0;

/** Grundform-Schlüssel, falls das Lexikon schon geladen ist, sonst null. */
export function loadedRepetitionKey() { return _repKey; }

/** Lexikon laden (einmal); löst mit dem Schlüssel oder null auf. */
export function loadRepetitionKey() {
  if (_repKey) return Promise.resolve(_repKey);
  if (_repKeyLoading) return _repKeyLoading;
  if (_repKeyFailedAt && Date.now() - _repKeyFailedAt < RETRY_MS) return Promise.resolve(null);
  _repKeyLoading = fetch('/' + LEXICON_DICT, { credentials: 'same-origin' })
    .then((r) => {
      if (!r.ok) throw new Error('lexicon_http_' + r.status);
      return r.arrayBuffer();
    })
    .then((buf) => {
      _repKey = makeRepetitionKey(createLemmatizer(makeLookup(new Fsa(new Uint8Array(buf)))));
      return _repKey;
    })
    .catch((e) => {
      _repKeyFailedAt = Date.now();
      console.debug('[style-marks] Lexikon nicht geladen:', e?.message || e);
      return null;
    })
    .finally(() => { _repKeyLoading = null; });
  return _repKeyLoading;
}

let _dictEntries = null;
let _dictLoading = null;
let _dictVersion = 0;
let _dictFailedAt = 0;

/** Stand des geladenen Wörterbuchs (zählt bei jedem Neuladen hoch). */
export function userDictVersion() { return _dictVersion; }

/** Wörterbuch (neu) laden; `force` nach einer Änderung. Fehler (offline, 5xx):
 *  bisheriger Stand (anfangs leer), nicht gemerkt — nach RETRY_MS neuer Versuch
 *  wie beim Lexikon. */
export function loadUserDict({ force = false } = {}) {
  if (_dictEntries && !force) return Promise.resolve(_dictEntries);
  if (_dictLoading) return _dictLoading;
  if (!force && _dictFailedAt && Date.now() - _dictFailedAt < RETRY_MS) return Promise.resolve([]);
  _dictLoading = fetch('/dictionary', { credentials: 'same-origin' })
    .then((r) => {
      if (!r.ok) throw new Error('dictionary_http_' + r.status);
      return r.json();
    })
    .then((j) => {
      _dictEntries = Array.isArray(j?.entries) ? j.entries : [];
      _dictFailedAt = 0;
      _dictVersion++;
      return _dictEntries;
    })
    .catch((e) => {
      _dictFailedAt = Date.now();
      console.debug('[style-marks] Wörterbuch nicht geladen:', e?.message || e);
      return _dictEntries || [];
    })
    .finally(() => { _dictLoading = null; });
  return _dictLoading;
}

/**
 * Namens-Stoppwörter aus dem Wörterbuch: grossgeschriebene Einträge, die für
 * dieses Buch (oder alle) und diese Sprache (oder jede) gelten.
 * @param {number|null} bookId
 * @param {string} language  Buchsprache ('de', 'en', …)
 * @returns {Set<string>}
 */
export function userDictNameStopwords(bookId, language) {
  if (!_dictEntries?.length) return new Set();
  const lang = String(language || '').toLowerCase();
  const words = _dictEntries
    .filter(e => (e.book_id == null || Number(e.book_id) === Number(bookId))
      && (!e.lang || e.lang === '*' || String(e.lang).toLowerCase().startsWith(lang)))
    .map(e => e.word);
  return nameStopwords([...buildDictionary(words).nouns]);
}
