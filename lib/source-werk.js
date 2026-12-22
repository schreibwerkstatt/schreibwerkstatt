'use strict';
// Ein vom Modell benanntes Werk (Felder `titel`, `autoren`, `container`, `jahr`,
// `typ`) → Kandidat in `sources`-naher Form. Geteilt von der Quellen-Erkennung
// im Buchtext (routes/jobs/source-detect.js) und dem Entwurf aus einem PDF
// (routes/jobs/source-pdf-draft.js); jeder Job hängt seine eigenen Felder an
// (Erwähnung bzw. Erscheinungsdatum).

const { parsePersonName } = require('./bib-parse');

const _clean = (s, max) => s.replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * @param {object} v        Modell-Fund
 * @param {Record<string,string>} typeMap  Modell-`typ` → CSL-Typ
 * @returns {{csl_type:string, title:string|null, authors:object[], container_title:string|null,
 *            year:string|null}|null}  null, wenn der Fund weder Titel noch Person benennt —
 *   das wäre ein Verzeichniseintrag ohne Gegenstand (dieselbe Grenze wie
 *   _hasIdentity in routes/sources.js).
 */
function normalizeModelWerk(v, typeMap) {
  if (!v || typeof v !== 'object') return null;
  const title = typeof v.titel === 'string' ? _clean(v.titel, 500) : '';
  const authors = (Array.isArray(v.autoren) ? v.autoren : [])
    .filter(s => typeof s === 'string' && s.trim())
    .slice(0, 20)
    .map(s => parsePersonName(s.trim().slice(0, 200), { natural: true }))
    .filter(Boolean);
  if (!title && !authors.length) return null;
  // Jahr nur als Jahreszahl übernehmen — das Modell schreibt gelegentlich
  // „1962/1970" oder „um 1962" in das Feld.
  const yearHit = /\b(1[0-9]{3}|2[0-9]{3})\b/.exec(String(v.jahr ?? ''));
  return {
    csl_type: typeMap[v.typ] || 'other',
    title: title || null,
    authors,
    container_title: typeof v.container === 'string' && v.container.trim() ? _clean(v.container, 500) : null,
    year: yearHit ? yearHit[1] : null,
  };
}

module.exports = { normalizeModelWerk };
