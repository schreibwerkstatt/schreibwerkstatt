'use strict';
// DOI-/ISBN-Lookup fuer die Quellen-Erfassung: fragt Crossref (DOI) bzw.
// OpenLibrary (ISBN) und liefert einen Quellen-ENTWURF in `sources`-Form.
// Gespeichert wird nichts — der User bestaetigt den Entwurf in der Quellen-Karte.
//
// KEIN KI-Call → normale Route statt Job-Queue, dieselbe Begruendung wie beim
// Geocoding-Proxy (lib/geocode.js / routes/geocode.js): die Job-Queue existiert,
// um Modell-Aufrufe zu serialisieren, ihre Token-Kosten zu buchen und lange
// Laeufe pollbar zu machen. Ein Metadaten-Lookup ist ein einzelner Fremd-Request
// von unter einer Sekunde, ohne Modell, ohne Token, ohne Mutex-Bedarf — als Job
// verpackt waere er langsamer als synchron und wuerde die Queue-Statistik mit
// Nicht-KI-Zeilen verwaessern.
//
// SSRF-Hygiene: die beiden Hosts sind Konstanten in diesem Modul. Der User-Input
// (DOI bzw. ISBN) wird validiert, normalisiert und ausschliesslich URL-encodiert
// in Pfad/Query genau dieser Hosts eingesetzt. Es gibt keinen Parameter, der eine
// URL, einen Host oder ein Schema durchreicht — auch keinen fuer eine
// self-hosted Instanz, denn beide Dienste sind oeffentliche Register.

const { parseNaturalName } = require('./corporate-name');
const { parseIssuedDate } = require('./issued-date');
const logger = require('../logger');
const { fetchWithTimeout } = require('./http-util');
const { asAbortError } = require('./abort.js');

const CROSSREF_BASE = 'https://api.crossref.org/works/';
const CROSSREF_SEARCH = 'https://api.crossref.org/works';
const OPENLIBRARY_BASE = 'https://openlibrary.org/api/books';
const OPENLIBRARY_SEARCH = 'https://openlibrary.org/search.json';
const REQUEST_TIMEOUT_MS = 8000;
const USER_AGENT = process.env.SOURCE_LOOKUP_USER_AGENT
  || 'Schreibwerkstatt/1.0 (self-hosted book tool)';

/** Netz-/Timeout-/Protokollfehler. Traegt `code` fuer die Route (→ 502). */
class LookupUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LookupUnavailableError';
    this.code = 'LOOKUP_UNAVAILABLE';
  }
}

/**
 * DOI normalisieren: akzeptiert `10.1000/xyz`, `doi:10.1000/xyz` und die
 * Resolver-Formen `https://doi.org/…`, `https://www.doi.org/…`, `dx.doi.org/…`
 * (auch ohne Schema). null, wenn es kein DOI ist.
 */
function normalizeDoi(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  s = s.replace(/^(?:https?:\/\/)?(?:dx\.|www\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').trim();
  if (s.length > 200) return null;
  return /^10\.\d{4,9}\/\S+$/.test(s) ? s : null;
}

/**
 * ISBN normalisieren: Bindestriche/Leerzeichen weg, `x` → `X`. Akzeptiert
 * ISBN-10 und ISBN-13 nach Form (keine Pruefsummen-Rechnung — eine falsche
 * Pruefsumme endet ohnehin als „nicht gefunden"). null, wenn es keine ISBN ist.
 */
function normalizeIsbn(raw) {
  const s = String(raw ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (!s) return null;
  if (/^\d{9}[\dX]$/.test(s)) return s;
  if (/^\d{13}$/.test(s)) return s;
  return null;
}

// `signal`: Abbruch des Aufrufers (Job gestoppt) — wirft dann AbortError statt
// LookupUnavailableError, damit der Abbruch nicht als Register-Ausfall durchgeht.
async function _fetchJson(url, { signal } = {}) {
  try {
    const r = await fetchWithTimeout(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' },
      redirect: 'follow',
      ...(signal ? { signal } : {}),
    }, REQUEST_TIMEOUT_MS);
    // 404 ist eine gueltige Antwort („kein Treffer"), kein Ausfall.
    if (r.status === 404) return null;
    if (!r.ok) throw new LookupUnavailableError(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    if (signal?.aborted) throw asAbortError(e);
    if (e instanceof LookupUnavailableError) throw e;
    throw new LookupUnavailableError(e?.name === 'AbortError' ? 'Timeout' : (e?.message || 'Netzwerkfehler'));
  }
}

// Leerer Entwurf mit allen Spalten, damit jeder Mapper dieselbe Form liefert und
// die Karte kein Feld „fehlt" statt „leer" sieht. Auch der PDF-Entwurf
// (routes/jobs/source-pdf-draft.js) startet von dieser Form.
function emptySourceDraft(csl_type = 'other') {
  return {
    csl_type, citekey: null, authors: [], editors: [],
    title: null, container_title: null, publisher: null, place: null, year: null,
    issued_date: null, edition: null, volume: null, issue: null, pages: null,
    doi: null, isbn: null, issn: null, url: null, accessed_at: null, note: null,
  };
}

function _str(v, max = 500) {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function _first(v) {
  return Array.isArray(v) ? v.find(x => x != null && String(x).trim() !== '') ?? null : v;
}

// OpenLibrary liefert Verlage/Orte je nach Endpunkt als `[{name}]` oder als
// blosse Strings — beides auf den Namen bringen, ohne `[object Object]` zu riskieren.
function _named(v) {
  const first = _first(v);
  if (first && typeof first === 'object') return _str(first.name);
  return _str(first);
}

// Crossref-Personen: `{family, given}` oder `{name}` fuer Koerperschaften.
function _crossrefPersons(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const p of arr.slice(0, 50)) {
    const family = _str(p?.family, 200);
    const given = _str(p?.given, 200);
    if (family) { out.push(given ? { family, given } : { family }); continue; }
    const literal = _str(p?.name, 200);
    if (literal) out.push({ literal });
  }
  return out;
}

// Crossref-Werktyp → `csl_type` (nur Werte aus db/sources.js#CSL_TYPES).
const CROSSREF_TYPES = {
  'journal-article': 'article',
  'journal-issue': 'article',
  'journal-volume': 'article',
  'journal': 'article',
  'book': 'book',
  'monograph': 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'proceedings': 'book',
  'book-chapter': 'chapter',
  'book-part': 'chapter',
  'book-section': 'chapter',
  'proceedings-article': 'chapter',
  'dissertation': 'thesis',
  'report': 'report',
  'report-component': 'report',
  'standard': 'report',
  'dataset': 'dataset',
  'database': 'dataset',
};

// Crossref liefert Titel mit JATS-/HTML-/MathML-Auszeichnung (`<i>E. coli</i>`,
// `H<sub>2</sub>O`, `<mml:math>…`). Die Tags fallen weg, ihr Text bleibt — in
// einem Titel-Feld waeren sie sonst sichtbarer Quelltext.
function _plainTitle(v) {
  const s = _str(v);
  return s ? _str(s.replace(/<\/?[a-z][a-z0-9]*(?::[a-z0-9-]+)?(?:\s[^<>]*)?>/gi, '')) : null;
}

// Das erste Datum mit Jahr: `issued` kommt bei manchen Eintraegen als
// `[[null]]` — dann traegt die Druck-/Online-Ausgabe das Jahr.
function _crossrefDateParts(msg) {
  for (const key of ['issued', 'published-print', 'published-online', 'created']) {
    const parts = msg[key]?.['date-parts']?.[0];
    if (Array.isArray(parts) && Number.isInteger(parts[0])) return parts;
  }
  return null;
}

/** Crossref-`message`-Objekt → Quellen-Entwurf. Pure → ohne Netz testbar. */
function mapCrossrefWork(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const d = emptySourceDraft(CROSSREF_TYPES[String(msg.type || '').toLowerCase()] || 'other');
  d.title = _plainTitle(_first(msg.title));
  d.container_title = _plainTitle(_first(msg['container-title']));
  d.publisher = _str(msg.publisher);
  d.place = _str(msg['publisher-location']);
  d.authors = _crossrefPersons(msg.author);
  d.editors = _crossrefPersons(msg.editor);
  const dateParts = _crossrefDateParts(msg);
  const year = dateParts ? dateParts[0] : null;
  d.year = Number.isInteger(year) ? String(year) : null;
  // Volles Datum nur mit Monat — ein blosses Jahr steht schon in `year`. Beim
  // Fachaufsatz setzen die Stile es nicht, es geht aber in den Export mit.
  if (d.year && Number.isInteger(dateParts?.[1])) {
    const pad = n => String(n).padStart(2, '0');
    d.issued_date = parseIssuedDate(`${d.year}-${pad(dateParts[1])}${Number.isInteger(dateParts[2]) ? `-${pad(dateParts[2])}` : ''}`);
  }
  d.edition = _str(msg['edition-number']);
  d.volume = _str(msg.volume);
  d.issue = _str(msg.issue);
  d.pages = _str(msg.page);
  d.doi = _str(msg.DOI, 200);
  d.isbn = _str(_first(msg.ISBN), 40);
  d.issn = _str(_first(msg.ISSN), 40);
  d.url = _str(msg.URL, 500);
  if (!d.title && !d.authors.length && !d.editors.length) return null;
  return d;
}

/** OpenLibrary-`jscmd=data`-Objekt → Quellen-Entwurf. Pure → ohne Netz testbar. */
function mapOpenLibraryBook(data, isbn = null) {
  if (!data || typeof data !== 'object') return null;
  const d = emptySourceDraft('book');
  const title = _str(data.title, 400);
  const subtitle = _str(data.subtitle, 400);
  d.title = title && subtitle ? `${title}: ${subtitle}`.slice(0, 500) : title;
  // OpenLibrary schreibt Personen als „Vorname Nachname" — dieselbe Aufteilung
  // wie beim BibTeX-Import, Koerperschaften bleiben literal (lib/corporate-name.js).
  d.authors = (Array.isArray(data.authors) ? data.authors.slice(0, 50) : [])
    .map(a => parseNaturalName(_str(a?.name, 200)))
    .filter(Boolean);
  d.publisher = _named(data.publishers);
  d.place = _named(data.publish_places);
  const year = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(String(data.publish_date || ''));
  d.year = year ? year[1] : null;
  d.isbn = isbn ? _str(isbn, 40) : _str(_first(data.identifiers?.isbn_13) || _first(data.identifiers?.isbn_10), 40);
  if (!d.title && !d.authors.length) return null;
  return d;
}

/**
 * DOI bei Crossref auflösen.
 * @returns {Promise<object|null>} Entwurf oder null (kein Treffer).
 * @throws {LookupUnavailableError} Netz-/Timeout-/Protokollfehler.
 */
async function lookupDoi(doi, { signal } = {}) {
  const clean = normalizeDoi(doi);
  if (!clean) return null;
  const json = await _fetchJson(`${CROSSREF_BASE}${encodeURIComponent(clean)}`, { signal });
  if (!json) return null;
  const draft = mapCrossrefWork(json.message);
  if (!draft) return null;
  // Der angefragte DOI ist verlaesslicher als ein fehlendes Feld in der Antwort.
  if (!draft.doi) draft.doi = clean;
  logger.info(`[quellen] doi-lookup ok doi=${clean} typ=${draft.csl_type}`);
  return draft;
}

/**
 * ISBN bei OpenLibrary auflösen.
 * @returns {Promise<object|null>} Entwurf oder null (kein Treffer).
 * @throws {LookupUnavailableError} Netz-/Timeout-/Protokollfehler.
 */
async function lookupIsbn(isbn, { signal } = {}) {
  const clean = normalizeIsbn(isbn);
  if (!clean) return null;
  const params = new URLSearchParams({ bibkeys: `ISBN:${clean}`, format: 'json', jscmd: 'data' });
  const json = await _fetchJson(`${OPENLIBRARY_BASE}?${params.toString()}`, { signal });
  // OpenLibrary antwortet auf einen unbekannten Schluessel mit `{}` statt 404.
  const data = json ? json[`ISBN:${clean}`] : null;
  if (!data) return null;
  const draft = mapOpenLibraryBook(data, clean);
  if (!draft) return null;
  logger.info(`[quellen] isbn-lookup ok isbn=${clean}`);
  return draft;
}

// ── Bibliografische Suche ────────────────────────────────────────────────────
// Gegenstueck zum ID-Lookup: hier gibt es keine Kennung, nur einen Titel und
// vielleicht einen Namen — so, wie ein Werk in einem Fliesstext erwaehnt wird
// (Job `source-detect`). Das macht die Suche unsicher, und die ganze Sorgfalt
// dieses Abschnitts liegt darum im ABLEHNEN: ein danebengegriffener Treffer
// waere schlimmer als gar keiner, weil er falsche Metadaten mit dem Anschein
// von Registerdaten in die Bibliothek traegt.
//
// Der Schwellenwert steht bewusst hoch und die Regel ist bewusst dumm
// (Token-Ueberlappung, kein Fuzzy-Matching): ein knapper Treffer wird verworfen
// und die Quelle bleibt als unbestaetigter Entwurf stehen — genau das, was der
// Autor dann von Hand prueft.

const SEARCH_ROWS = 5;

// Abgleich Kandidat ↔ Treffer (Titel-Tokens, Personen, Jahr): ./source-lookup/match.js.
const { titleTokens, titleMatch, acceptMatch } = require('./source-lookup/match');

/** OpenLibrary-`search.json`-Doc → Quellen-Entwurf. Pure → ohne Netz testbar.
 *
 *  Ein search.json-Doc ist ein WERK, keine Ausgabe: `isbn`, `publisher` und
 *  `place` sind Listen ueber alle Ausgaben, `first_publish_year` gehoert zur
 *  ersten. Daraus ISBN, Verlag und Ort zu nehmen, setzte eine Ausgabe zusammen,
 *  die es nie gab — mit dem Anschein geprueften Registerdaten. Der Entwurf traegt
 *  darum nur Titel, Personen und das Erstausgabejahr; die Ausgabe ergaenzt der
 *  Autor (oder ein ISBN-Lookup, der genau eine Ausgabe aufloest). */
function mapOpenLibrarySearchDoc(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const d = emptySourceDraft('book');
  const title = _str(doc.title, 400);
  const subtitle = _str(doc.subtitle, 400);
  d.title = title && subtitle ? `${title}: ${subtitle}`.slice(0, 500) : title;
  d.authors = (Array.isArray(doc.author_name) ? doc.author_name.slice(0, 50) : [])
    .map(n => parseNaturalName(_str(n, 200)))
    .filter(Boolean);
  d.year = Number.isInteger(doc.first_publish_year) ? String(doc.first_publish_year) : null;
  if (!d.title && !d.authors.length) return null;
  return d;
}

const CROSSREF_SELECT = [
  // `published-print`/`-online`: Rueckfall, wenn `issued` kein Jahr traegt.
  'DOI', 'title', 'author', 'editor', 'issued', 'published-print', 'published-online', 'container-title', 'publisher',
  'publisher-location', 'type', 'ISBN', 'ISSN', 'page', 'volume', 'issue', 'URL', 'edition-number',
].join(',');

/** Freitext-Suche bei Crossref (Aufsaetze, Berichte, alles mit DOI). */
async function _searchCrossref(candidate, signal) {
  const q = [candidate.title, ...(candidate.authors || []).map(a => (typeof a === 'string' ? a : a?.family))]
    .filter(Boolean).join(' ').slice(0, 300);
  if (!q) return [];
  const params = new URLSearchParams({
    'query.bibliographic': q,
    rows: String(SEARCH_ROWS),
    select: CROSSREF_SELECT,
  });
  const json = await _fetchJson(`${CROSSREF_SEARCH}?${params.toString()}`, { signal });
  const items = json?.message?.items;
  return (Array.isArray(items) ? items : []).map(mapCrossrefWork).filter(Boolean);
}

/** Freitext-Suche bei OpenLibrary (Buecher). */
async function _searchOpenLibrary(candidate, signal) {
  const params = new URLSearchParams({
    limit: String(SEARCH_ROWS),
    fields: 'title,subtitle,author_name,first_publish_year',
  });
  if (candidate.title) params.set('title', String(candidate.title).slice(0, 300));
  const authorStr = (candidate.authors || [])
    .map(a => (typeof a === 'string' ? a : [a?.given, a?.family].filter(Boolean).join(' ')))
    .filter(Boolean).join(' ').slice(0, 200);
  if (authorStr) params.set('author', authorStr);
  if (!params.has('title') && !params.has('author')) return [];
  const json = await _fetchJson(`${OPENLIBRARY_SEARCH}?${params.toString()}`, { signal });
  const docs = json?.docs;
  return (Array.isArray(docs) ? docs : []).map(mapOpenLibrarySearchDoc).filter(Boolean);
}

// Welches Register zuerst? Nach Werktyp — und danach einmal das andere, weil
// Buecher auch bei Crossref und Aufsaetze gelegentlich bei OpenLibrary liegen.
// Mehr als zwei Fremd-Requests pro Kandidat gibt es nicht.
const BOOKISH = new Set(['book', 'chapter', 'thesis', 'other', 'film']);

// Schutzschalter: scheitert ein Register so oft IN FOLGE, fragt der Lauf es
// nicht mehr — sonst wartet bei einem haengenden Dienst jeder Kandidat den
// vollen Timeout ab (40 Kandidaten × 8 s). Ein Erfolg setzt die Folge zurueck.
const REGISTER_TRIP = 3;
const REGISTERS = ['crossref', 'openlibrary'];

/** Zustand der Register EINES Laufs (vom Job erzeugt, an searchWork gereicht):
 *  `failed` zaehlt ausgefallene Anfragen, `down` die abgeschalteten Register. */
function createRegisterStatus() {
  return {
    failed: 0,
    streak: {},
    down: [],
    get unavailable() { return this.down.length > 0; },
    get allDown() { return this.down.length >= REGISTERS.length; },
  };
}

/** Ausfall eines Registers vermerken (auch fuer Aufrufer mit eigenen Lookups). */
function noteRegisterFailure(status, register) {
  if (!status) return;
  status.failed++;
  status.streak[register] = (status.streak[register] || 0) + 1;
  if (status.streak[register] >= REGISTER_TRIP && !status.down.includes(register)) {
    status.down.push(register);
    logger.warn(`[quellen] register ${register} ${REGISTER_TRIP}× in Folge ausgefallen — fuer diesen Lauf abgeschaltet`);
  }
}

function noteRegisterSuccess(status, register) {
  if (status) status.streak[register] = 0;
}

/**
 * Ein im Text erwaehntes Werk in den Registern suchen und, wenn der Treffer die
 * Pruefung besteht, als angereicherten Entwurf zurueckgeben.
 *
 * @param {object} candidate `{ title, authors, year, csl_type }` — was der Text hergibt.
 * @param {object} [opts]     `{ signal, status }` — `signal`: Abbruch des Jobs; wirft
 *                            dann AbortError, statt das Register als ausgefallen zu
 *                            werten. `status`: createRegisterStatus() des Laufs —
 *                            zaehlt Ausfaelle und schaltet ein dauernd ausfallendes
 *                            Register ab (ohne `status` gilt beides je Aufruf).
 * @returns {Promise<{draft: object, sim: number, authorHit: boolean, register: string}|null>}
 *          null = kein belastbarer Treffer (der Aufrufer behaelt seinen Entwurf).
 *          Ein Register-Ausfall wirft nicht, er steht in `status`.
 */
async function searchWork(candidate, { signal, status = createRegisterStatus() } = {}) {
  if (!candidate?.title || !String(candidate.title).trim()) return null;
  // Zeitungs-/Magazinartikel fuehrt keines der beiden Register — eine Suche
  // kostet nur Requests und findet bestenfalls ein gleichnamiges Buch.
  if (candidate.csl_type === 'newspaper') return null;
  const order = BOOKISH.has(candidate.csl_type)
    ? [['openlibrary', _searchOpenLibrary], ['crossref', _searchCrossref]]
    : [['crossref', _searchCrossref], ['openlibrary', _searchOpenLibrary]];

  const label = `"${String(candidate.title).slice(0, 120)}"`
    + ` autoren=${(candidate.authors || []).length} jahr=${candidate.year || '-'}`;
  for (const [register, search] of order) {
    if (status.down.includes(register)) {
      logger.info(`[quellen] werk-suche ${register} uebersprungen (abgeschaltet) ${label}`);
      continue;
    }
    let hits = [];
    try {
      hits = await search(candidate, signal);
      noteRegisterSuccess(status, register);
    } catch (e) {
      if (signal?.aborted) throw e;
      // Ein ausgefallenes Register darf das andere nicht mitreissen.
      logger.warn(`[quellen] werk-suche ${register} fehlgeschlagen ${label}: ${e.message}`);
      noteRegisterFailure(status, register);
      continue;
    }
    let best = null;
    const reasons = [];
    for (const hit of hits) {
      const verdict = acceptMatch(candidate, hit);
      if (!verdict.ok) { reasons.push(`${verdict.reason}@${verdict.sim.toFixed(2)}`); continue; }
      if (!best || verdict.sim > best.sim) best = { draft: hit, sim: verdict.sim, authorHit: verdict.authorHit, register };
    }
    if (best) {
      logger.info(`[quellen] werk-suche ${register} treffer ${label} sim=${best.sim.toFixed(2)} autor=${best.authorHit}`);
      return best;
    }
    logger.info(`[quellen] werk-suche ${register} ${hits.length ? `abgelehnt [${reasons.join(', ')}]` : 'kein treffer'} ${label}`);
  }
  return null;
}

// ── Themen-Suche (Recherche-Chat-Werkzeug `lookup_literature`) ───────────────
// Anders als searchWork, das EIN bekanntes Werk wiederfindet und streng prueft,
// liefert diese Suche eine Trefferliste zu einem Thema. Keine acceptMatch-
// Pruefung: das Modell sieht die Treffer als Kandidaten und entscheidet selbst.
const LITERATURE_ROWS_MAX = 10;

async function _topicCrossref(q, rows, signal) {
  const params = new URLSearchParams({ query: q.slice(0, 300), rows: String(rows), select: CROSSREF_SELECT });
  const json = await _fetchJson(`${CROSSREF_SEARCH}?${params.toString()}`, { signal });
  const items = json?.message?.items;
  return (Array.isArray(items) ? items : []).map(mapCrossrefWork).filter(Boolean);
}

async function _topicOpenLibrary(q, rows, signal) {
  const params = new URLSearchParams({
    q: q.slice(0, 300), limit: String(rows),
    fields: 'title,subtitle,author_name,first_publish_year',
  });
  const json = await _fetchJson(`${OPENLIBRARY_SEARCH}?${params.toString()}`, { signal });
  const docs = json?.docs;
  return (Array.isArray(docs) ? docs : []).map(mapOpenLibrarySearchDoc).filter(Boolean);
}

/**
 * Literatur zu einem Thema in den Registern suchen.
 * @param {string} q        Suchtext.
 * @param {object} [opts]   `{ register: 'artikel'|'buch'|'beide', rows, signal }`.
 * @returns {Promise<{hits: Array<{draft, register}>, failed: string[]}>}
 *          `failed` nennt ausgefallene Register — ein Ausfall ist kein „nichts gefunden".
 *          Ein abgebrochenes `signal` wirft AbortError.
 */
async function searchLiterature(q, { register = 'beide', rows = 5, signal } = {}) {
  const query = String(q || '').trim();
  if (!query) return { hits: [], failed: [] };
  const n = Math.min(Math.max(parseInt(rows, 10) || 5, 1), LITERATURE_ROWS_MAX);
  const plan = [];
  if (register !== 'buch') plan.push(['crossref', _topicCrossref]);
  if (register !== 'artikel') plan.push(['openlibrary', _topicOpenLibrary]);
  const hits = [];
  const failed = [];
  await Promise.all(plan.map(async ([name, fn]) => {
    try {
      for (const draft of await fn(query, n, signal)) hits.push({ draft, register: name });
    } catch (e) {
      if (e?.name === 'AbortError' && signal?.aborted) throw e;
      logger.warn(`[quellen] literatur-suche ${name} fehlgeschlagen: ${e.message}`);
      failed.push(name);
    }
  }));
  return { hits, failed };
}

module.exports = {
  emptySourceDraft,
  searchLiterature,
  LookupUnavailableError,
  CROSSREF_TYPES,
  normalizeDoi, normalizeIsbn,
  mapCrossrefWork, mapOpenLibraryBook, mapOpenLibrarySearchDoc,
  lookupDoi, lookupIsbn,
  titleTokens, titleMatch, acceptMatch, searchWork,
  createRegisterStatus, noteRegisterFailure, noteRegisterSuccess, REGISTER_TRIP,
};
