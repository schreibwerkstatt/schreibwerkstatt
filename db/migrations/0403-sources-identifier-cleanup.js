'use strict';
// Quellen: unbrauchbare Kennungen leeren und zerlegte Koerperschaften wieder
// zusammensetzen — Daten, die vor der Feldpruefung der Schreibwege
// (lib/source-ids.js, lib/source-validate.js) gespeichert wurden.
//
//   isbn             Pruefziffer falsch (ISBN-10 mod 11, ISBN-13 mod 10) oder
//                    keine ISBN-Form → NULL; ebenso jede ISBN an einer Webseite
//                    oder einem Zeitungsartikel (`website`/`newspaper`): diese
//                    Gattungen haben keine ISBN — eine dort erfasste Zahl ist
//                    eine Seiten-ID, die die Pruefziffer zufaellig besteht
//                    (Prod: 2147483001 an vier verschiedenen Webseiten)
//   doi              nicht in der Form `10.NNNN/…` (auch als doi.org-Link oder
//                    mit `doi:`-Praefix gueltig) → NULL
//   container_title  nur eine Webadresse (http(s)://… ohne Leerzeichen) → NULL;
//                    dort gehoert der Name der Website/Zeitschrift hin
//   authors/editors  eine in Vor-/Nachname zerlegte Koerperschaft
//                    ({given: 'Contributors to Wikimedia', family: 'projects'},
//                    so von der Browser-Erweiterung erfasst) → {literal}.
//                    Erkennung ueber public/js/sources/corporate-name.js, hier
//                    zusaetzlich nur bei mindestens drei Woertern: Bestandsdaten
//                    kann der User im Formular bewusst so getrennt haben, und
//                    die Heuristik hielte auch «Mary Staff» fuer eine Firma.
//                    Ein invertiertes Literal («der Wikimedia-Projekte, Autoren»)
//                    bleibt stehen — ohne Regel, die es sicher erkennt.
//
// Die Kennungs-Pruefungen stehen hier als eingefrorene Kopie und nicht als
// require auf lib/source-ids.js: eine Migration muss in Jahren noch dasselbe tun, auch wenn
// sich die Regel im Code weiterentwickelt.
//
// Reine Datenmigration, kein Schema. `updated_at` wird fuer geaenderte Zeilen
// gesetzt (die Quelle hat sich inhaltlich geaendert; doc_indexed_at < updated_at
// markiert ihren PDF-Index damit als stale — gewollt, die Metadaten sind Teil
// des Suchtexts).

function _isbnOk(raw) {
  const s = String(raw).replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (s[i] === 'X' ? 10 : Number(s[i])) * (10 - i);
    return sum % 11 === 0;
  }
  if (/^\d{13}$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(s[i]) * (i % 2 ? 3 : 1);
    return sum % 10 === 0;
  }
  return false;
}

function _doiOk(raw) {
  const s = String(raw).trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').trim();
  return s.length <= 200 && /^10\.\d{4,9}\/\S+$/.test(s);
}

function _bareUrl(raw) {
  const s = String(raw).trim();
  return /^https?:\/\//i.test(s) && !/\s/.test(s);
}

const _filled = v => v != null && String(v).trim() !== '';

const { isCorporateName } = require('../../public/js/sources/corporate-name.js');

/** Personen-JSON mit zerlegten Koerperschaften als {literal}; null = unveraendert. */
function _literalizePersons(json) {
  let list;
  try { list = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(list)) return null;
  let changed = false;
  const out = list.map(p => {
    if (!p || typeof p !== 'object' || p.literal || typeof p.family !== 'string') return p;
    const full = [p.given, p.family].filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()).join(' ');
    if (full.split(' ').length < 3 || !isCorporateName(full)) return p;
    changed = true;
    return { literal: full };
  });
  return changed ? JSON.stringify(out) : null;
}

module.exports = {
  version: 403,
  up(db) {
    const rows = db.prepare(`
      SELECT id, csl_type, isbn, doi, container_title, authors, editors FROM sources
    `).all();
    const upd = db.prepare(`
      UPDATE sources
         SET isbn = ?, doi = ?, container_title = ?, authors = ?, editors = ?,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ?
    `);
    for (const r of rows) {
      const noIsbnType = r.csl_type === 'website' || r.csl_type === 'newspaper';
      const isbn = _filled(r.isbn) && (noIsbnType || !_isbnOk(r.isbn)) ? null : r.isbn;
      const doi = _filled(r.doi) && !_doiOk(r.doi) ? null : r.doi;
      const ct = _filled(r.container_title) && _bareUrl(r.container_title) ? null : r.container_title;
      const authors = _literalizePersons(r.authors) ?? r.authors;
      const editors = _literalizePersons(r.editors) ?? r.editors;
      if (isbn !== r.isbn || doi !== r.doi || ct !== r.container_title
          || authors !== r.authors || editors !== r.editors) {
        upd.run(isbn, doi, ct, authors, editors, r.id);
      }
    }
  },
};
