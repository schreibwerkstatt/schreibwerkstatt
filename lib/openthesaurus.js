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
const { abortError } = require('./abort');

const API = 'https://www.openthesaurus.de/synonyme/search';
const FETCH_TIMEOUT_MS = 6000;
const MAX_BYTES = 512 * 1024;
// Antworten ändern sich selten; der Cache spart den Round-Trip beim erneuten
// Öffnen des Pickers und schont die (unbezahlte) API. Verdrängt wird der am
// längsten ungenutzte Eintrag (Map-Reihenfolge, ein Treffer sortiert neu ein).
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 1000;

const _cache = new Map(); // q → { at, data }
// Laufende Abrufe je Suchwort: zwei Picker (Tabs, Web-App + Mac) zum selben
// Wort lösen nur einen Request aus.
const _inflight = new Map(); // q → Promise<data>

function _unavailable(cause) {
  const e = new Error('OpenThesaurus nicht erreichbar');
  e.code = 'THESAURUS_UNAVAILABLE';
  if (cause) e.cause = cause;
  return e;
}

function cleanTerm(term) {
  return String(term || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
}

function _cacheGet(q) {
  const hit = _cache.get(q);
  if (!hit) return null;
  _cache.delete(q);
  if (Date.now() - hit.at >= CACHE_TTL_MS) return null;
  _cache.set(q, hit);
  return hit.data;
}

function _cacheSet(q, data) {
  _cache.delete(q);
  while (_cache.size >= CACHE_MAX) _cache.delete(_cache.keys().next().value);
  _cache.set(q, { at: Date.now(), data });
}

// Der eigentliche Abruf hängt an keinem Aufrufer-Signal: er ist geteilt, sein
// Deckel ist FETCH_TIMEOUT_MS. Ein Aufrufer, der abbricht, steigt nur aus.
async function _fetchShared(q, fetchImpl) {
  const url = `${API}?q=${encodeURIComponent(q)}&format=application/json&baseform=true`;
  let data;
  try {
    const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, FETCH_TIMEOUT_MS, { fetchImpl });
    if (!res.ok) throw _unavailable(new Error(`HTTP ${res.status}`));
    data = JSON.parse((await readCapped(res, MAX_BYTES)).toString('utf8'));
  } catch (e) {
    if (e.code === 'THESAURUS_UNAVAILABLE') throw e;
    throw _unavailable(e);
  }
  _cacheSet(q, data);
  return data;
}

// Wartet auf `promise`, steigt aber bei `signal` sofort mit AbortError aus.
function _raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

async function fetchRaw(q, { signal, fetchImpl } = {}) {
  const cached = _cacheGet(q);
  if (cached) return cached;
  let p = _inflight.get(q);
  if (!p) {
    p = _fetchShared(q, fetchImpl).finally(() => _inflight.delete(q));
    // Niemand wartet mehr (alle Aufrufer abgebrochen): kein unhandled rejection.
    p.catch(() => {});
    _inflight.set(q, p);
  }
  return _raceAbort(p, signal);
}

const _lower = (s) => s.toLowerCase();
// ß und ss gleichgesetzt: OpenThesaurus führt nur «groß», in der Schweiz steht «gross».
const _foldEszett = (s) => _lower(s).replace(/ß/g, 'ss');
// Höchstens so viele ß-Schreibungen je Wort nachschlagen (jede ist ein Abruf).
const ESZETT_VARIANTS_MAX = 3;

/** ß-Schreibungen eines Worts mit ss, je Stelle eine («heisst» → «heißt»). */
function eszettVariants(word) {
  return [...String(word || '').matchAll(/ss/g)]
    .slice(0, ESZETT_VARIANTS_MAX)
    .map(m => word.slice(0, m.index) + 'ß' + word.slice(m.index + 2));
}

/** Einträge aller Bedeutungsgruppen, ohne das Suchwort und ohne Dubletten.
 *  OpenThesaurus sucht unscharf («fügen» bringt auch die Gruppe von «fugen»):
 *  eine Gruppe zählt nur, wenn einer ihrer Terme das Suchwort ist. Terme mit
 *  «…» («Haus...», «...haus») sind Wortbausteine, kein Ersatzwort.
 *  `gruppe` zählt nur Gruppen, die mindestens einen Eintrag behalten.
 *  Führt keine Gruppe das Wort genau so, gilt ss = ß («gross» → «groß»); der
 *  genaue Treffer geht vor, sonst mischte «Masse» die Gruppen von «Maße» bei.
 *  Ein klein geschriebenes Wort ist kein Substantiv: dann gehen Gruppen mit genau
 *  dieser Schreibung vor («meiden» ohne die Gruppe von «das Meiden»). Gross kann
 *  Satzanfang sein und bleibt offen. */
function extractSynonyms(data, queryWord) {
  if (/^\p{Ll}/u.test(queryWord)) {
    const sameCase = _extract(data, queryWord, _lower, (s) => s);
    if (sameCase.length) return sameCase;
  }
  const exact = _extract(data, queryWord, _lower);
  return exact.length || !/ss/i.test(queryWord) ? exact : _extract(data, queryWord, _foldEszett);
}

// `norm` vergleicht Einträge (Dubletten), `match` die Terme mit dem Suchwort.
function _extract(data, queryWord, norm, match = norm) {
  const synsets = Array.isArray(data?.synsets) ? data.synsets : [];
  const query = norm(queryWord);
  const seen = new Set([query]);
  const out = [];
  let gruppe = 0;
  for (const synset of synsets) {
    const terms = (Array.isArray(synset?.terms) ? synset.terms : [])
      .map(t => ({ clean: cleanTerm(t?.term), level: (t?.level || '').trim() }))
      .filter(t => t.clean);
    if (!terms.some(t => match(t.clean) === match(queryWord))) continue;
    let added = false;
    for (const t of terms) {
      if (t.clean.includes('...') || t.clean.includes('…')) continue;
      const key = norm(t.clean);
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
 *  "gehen"), ohne beides mit ß statt ss ("verliess" → "verließ" → "verlassen"). Grundform-Treffer sind nicht flektiert: ihr Hinweis nennt die
 *  Grundform immer, vor einer Stilangabe. `baseFormHint(lemma)` liefert den
 *  übersetzten Hinweis (der Mac-Client reicht nur wort/hinweis durch).
 *  Rückgabe `{ synonyme, lemma }`; wirft `THESAURUS_UNAVAILABLE`. */
async function lookup(word, opts = {}) {
  for (const w of [word, ...eszettVariants(word)]) {
    if (opts.signal?.aborted) break;
    const hit = await _lookupForm(w, opts);
    if (hit) return hit;
  }
  return { synonyme: [], lemma: null };
}

// Eine Schreibung: direkter Treffer, sonst über die Grundformen; null ohne Treffer.
async function _lookupForm(word, { signal, fetchImpl, baseFormHint = (l) => l }) {
  const first = await fetchRaw(word, { signal, fetchImpl });
  const direct = extractSynonyms(first, word);
  if (direct.length > 0) return { synonyme: direct, lemma: null };
  for (const lemma of orderBaseforms(word, first?.baseforms)) {
    if (signal?.aborted) break;
    const hits = extractSynonyms(await fetchRaw(lemma, { signal, fetchImpl }), lemma);
    if (hits.length === 0) continue;
    const base = baseFormHint(lemma);
    return {
      synonyme: hits.map(h => ({ ...h, hinweis: [base, h.hinweis].filter(Boolean).join(', ') })),
      lemma,
    };
  }
  return null;
}

function _resetCache() { _cache.clear(); _inflight.clear(); }
function _cacheSize() { return _cache.size; }

module.exports = {
  lookup, orderBaseforms, extractSynonyms, eszettVariants, cleanTerm,
  _resetCache, _cacheSize, _CACHE_MAX: CACHE_MAX,
};
