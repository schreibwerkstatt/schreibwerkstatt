'use strict';
// OpenThesaurus (openthesaurus.de) — deutscher Community-Thesaurus von Daniel Naber.
// Konsument: GET /openthesaurus/synonyms (routes/proxies.js), von dort Web-App
// (editor/synonyme.js) und Mac-Client (Bridge, Synonym-Controller).
//
// Die JSON-API liefert Bedeutungsgruppen (synsets); jede wird als `gruppe`
// (0, 1, …) an ihren Einträgen mitgegeben, damit der Picker die Bedeutungen
// trennen kann. Terme tragen Kontext in Klammern ("(sich) identifizieren (mit)"),
// der fürs Ersetzen gestrippt wird.
//
// Fester Host, keine User-URL → kein SSRF-Guard; Timeout und Byte-Deckel über
// lib/http-util.js. Ein Ausfall wirft `THESAURUS_UNAVAILABLE` — sonst sähe er im
// Picker aus wie «keine Treffer».

const { fetchWithTimeout, readCapped } = require('./http-util');

const API = 'https://www.openthesaurus.de/synonyme/search';
const FETCH_TIMEOUT_MS = 6000;
const MAX_BYTES = 512 * 1024;
// Antworten ändern sich selten; der Cache spart den Round-Trip beim erneuten
// Öffnen des Pickers und schont die (unbezahlte) API.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 1000;

const _cache = new Map(); // q → { at, data }

function _unavailable(cause) {
  const e = new Error('OpenThesaurus nicht erreichbar');
  e.code = 'THESAURUS_UNAVAILABLE';
  if (cause) e.cause = cause;
  return e;
}

function cleanTerm(term) {
  return String(term || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

async function fetchRaw(q, { signal, fetchImpl } = {}) {
  const hit = _cache.get(q);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  const url = `${API}?q=${encodeURIComponent(q)}&format=application/json&baseform=true`;
  let data;
  try {
    const res = await fetchWithTimeout(url, { signal, headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, { fetchImpl });
    if (!res.ok) throw _unavailable(new Error(`HTTP ${res.status}`));
    data = JSON.parse((await readCapped(res, MAX_BYTES)).toString('utf8'));
  } catch (e) {
    if (e.code === 'THESAURUS_UNAVAILABLE') throw e;
    if (e.name === 'AbortError' && signal?.aborted) throw e;
    throw _unavailable(e);
  }
  if (_cache.size >= CACHE_MAX) _cache.delete(_cache.keys().next().value);
  _cache.set(q, { at: Date.now(), data });
  return data;
}

/** Einträge aller Bedeutungsgruppen, ohne das Suchwort und ohne Dubletten.
 *  OpenThesaurus sucht unscharf («fügen» bringt auch die Gruppe von «fugen»):
 *  eine Gruppe zählt nur, wenn einer ihrer Terme das Suchwort ist. Terme mit
 *  «…» («Haus...», «...haus») sind Wortbausteine, kein Ersatzwort.
 *  `gruppe` zählt nur Gruppen, die mindestens einen Eintrag behalten. */
function extractSynonyms(data, queryWord) {
  const synsets = Array.isArray(data?.synsets) ? data.synsets : [];
  const query = queryWord.toLowerCase();
  const seen = new Set([query]);
  const out = [];
  let gruppe = 0;
  for (const synset of synsets) {
    const terms = (Array.isArray(synset?.terms) ? synset.terms : [])
      .map(t => ({ clean: cleanTerm(t?.term), level: (t?.level || '').trim() }))
      .filter(t => t.clean);
    if (!terms.some(t => t.clean.toLowerCase() === query)) continue;
    let added = false;
    for (const t of terms) {
      if (t.clean.includes('...') || t.clean.includes('…')) continue;
      const key = t.clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ wort: t.clean, hinweis: t.level, gruppe });
      added = true;
    }
    if (added) gruppe++;
  }
  return out;
}

const _fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '');

function _commonPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Grundformen in der Reihenfolge der API, aber die nach hinten, die erst ohne
 *  Umlaut/Akzent zum Wort passen (OpenThesaurus liefert für «fügte» zuerst
 *  «fugen», dann «fügen»). Das Wort selbst fällt heraus. */
function orderBaseforms(word, baseforms) {
  const w = word.toLowerCase();
  const fw = _fold(w);
  const diacriticMismatch = (b) => _commonPrefix(fw, _fold(b)) > _commonPrefix(w, b);
  const list = (Array.isArray(baseforms) ? baseforms : [])
    .filter(b => b && b.toLowerCase() !== w);
  return [
    ...list.filter(b => !diacriticMismatch(b.toLowerCase())),
    ...list.filter(b => diacriticMismatch(b.toLowerCase())),
  ];
}

/** Synonyme zu `word`; ohne direkten Treffer über die Grundform ("ging" →
 *  "gehen"). Grundform-Treffer sind nicht flektiert: ihr Hinweis nennt die
 *  Grundform immer, vor einer Stilangabe. `baseFormHint(lemma)` liefert den
 *  übersetzten Hinweis (der Mac-Client reicht nur wort/hinweis durch).
 *  Rückgabe `{ synonyme, lemma }`; wirft `THESAURUS_UNAVAILABLE`. */
async function lookup(word, { signal, fetchImpl, baseFormHint = (l) => l } = {}) {
  const first = await fetchRaw(word, { signal, fetchImpl });
  const direct = extractSynonyms(first, word);
  if (direct.length > 0) return { synonyme: direct, lemma: null };
  for (const lemma of orderBaseforms(word, first?.baseforms)) {
    if (signal?.aborted) break;
    const hits = extractSynonyms(await fetchRaw(lemma, { signal, fetchImpl }), lemma);
    if (hits.length === 0) continue;
    const base = baseFormHint(lemma);
    return {
      synonyme: hits.map(h => ({ ...h, hinweis: [base, h.hinweis].filter(Boolean).join(' · ') })),
      lemma,
    };
  }
  return { synonyme: [], lemma: null };
}

function _resetCache() { _cache.clear(); }

module.exports = { lookup, orderBaseforms, extractSynonyms, cleanTerm, _resetCache };
