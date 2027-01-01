'use strict';
// Client für opencaselaw.ch: Schweizer Gerichtsentscheide und Gesetzestexte
// (Bund über Fedlex, Kantone über deren Sammlungen), ohne Schlüssel, nur lesend.
// Konsument: die Werkzeuge `lookup_law` und `search_court_decisions` des
// Recherche-Chats (routes/jobs/chat-tools/tools-law.js).
//
// SSRF: fester Host in diesem Modul, Eingaben gehen nur URL-encodiert in Pfad
// und Query. Datenschutz: der Betreiber speichert den Anfragetext unbefristet —
// es dürfen nur juristische Stichwörter hinaus, nie Manuskripttext oder Namen
// (Regel im Prompt: public/js/prompts/recherche-recht.js). Abschaltbar über
// `websearch.opencaselaw`.
//
// Fehlerbild: HTTP-Fehler, Timeout, kaputtes JSON → Error mit
// `code = 'LAW_UNAVAILABLE'`. Ein `{ error }` im Body (HTTP 200) und ein 404 sind
// KEIN Ausfall, sondern eine Auskunft («kein solcher Erlass») und kommen als
// `{ error }` zurück. Ein Abbruch des Aufrufers kommt als AbortError durch.

const appSettings = require('./app-settings');
const logger = require('../logger');
const { fetchWithTimeout, readCapped } = require('./http-util');

const BASE = 'https://mcp.opencaselaw.ch/api';
// Die Entscheid-Suche braucht regelmässig 4–6 s.
const TIMEOUT_MS = 15_000;
// Ein einzelner langer Entscheid trägt mehrere hunderttausend Zeichen.
const MAX_BYTES = 5 * 1024 * 1024;
const USER_AGENT = 'Schreibwerkstatt/1.0 (self-hosted book tool)';

function isEnabled() {
  return appSettings.get('websearch.opencaselaw') !== false;
}

function _unavailable(msg, cause) {
  const e = new Error(msg);
  e.code = 'LAW_UNAVAILABLE';
  if (cause) e.cause = cause;
  return e;
}

async function _get(path, params, { signal } = {}) {
  const qs = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  const t0 = Date.now();
  const line = (rest) => `opencaselaw ${path}${qs ? `?${qs.slice(0, 200)}` : ''} ${rest} ms=${Date.now() - t0}`;
  try {
    const res = await fetchWithTimeout(`${BASE}${path}${qs ? `?${qs}` : ''}`, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal,
    }, TIMEOUT_MS, { timeoutCode: 'LAW_TIMEOUT' });
    if (!res.ok && res.status !== 404) throw _unavailable(`HTTP ${res.status}`);
    const json = JSON.parse((await readCapped(res, MAX_BYTES)).toString('utf8'));
    if (res.status === 404) {
      logger.info(line('404'));
      return { error: typeof json?.detail === 'string' ? json.detail : 'nicht gefunden' };
    }
    logger.info(line(json?.error ? 'ohne Treffer' : 'ok'));
    return json;
  } catch (e) {
    if (signal?.aborted) throw e;
    logger.warn(line(`fehlgeschlagen: ${e.message}`));
    throw e.code === 'LAW_UNAVAILABLE' ? e : _unavailable(e.message, e);
  }
}

/** Ein Artikel eines Erlasses. `gesetz` = Abkürzung, Titel oder SR-/Erlassnummer;
 *  `asOf` (YYYY-MM-DD) wirkt nur beim Bundesrecht. */
function getLaw(gesetz, { article, asOf, canton = 'CH', signal } = {}) {
  const fed = canton === 'CH';
  return _get(`/laws/${encodeURIComponent(gesetz)}${fed ? '' : `/${encodeURIComponent(canton)}`}`,
    { article, as_of: fed ? asOf : null, language: 'de' }, { signal });
}

/** Stichwort-Suche in den GELTENDEN Gesetzestexten. */
function searchLaws(q, { sr, canton, limit = 8, signal } = {}) {
  return _get('/laws/search', { query: q, sr_number: sr, canton, language: 'de', limit }, { signal });
}

function searchDecisions(q, { from, to, canton, limit = 8, signal } = {}) {
  return _get('/decisions', { query: q, date_from: from, date_to: to, canton, limit, include_pinpoint: false }, { signal });
}

/** Ganzer Entscheid; `id` = decision_id, BGE-Fundstelle oder Aktenzeichen. */
function getDecision(id, { signal } = {}) {
  return _get(`/decisions/${encodeURIComponent(id)}`, {}, { signal });
}

/** Erwägungen eines Entscheids, die zu `claim` passen. */
function findConsiderations(id, claim, { signal } = {}) {
  return _get(`/relevant-erwaegung/${encodeURIComponent(id)}`, { claim, top_k: 3 }, { signal });
}

module.exports = { isEnabled, getLaw, searchLaws, searchDecisions, getDecision, findConsiderations };
