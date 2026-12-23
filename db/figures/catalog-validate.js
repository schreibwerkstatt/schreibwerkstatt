'use strict';
// Prüfung des Katalog-PUT (`PUT /figures/:book_id`, saveFigurenToDb im Modus figId,
// Ganz-Ersatz mit `onMissing: 'delete'`). Zwei Stufen:
//
// 1. `validateCatalogFiguren` (pur): Form des Bodys. Ohne sie enden ein fehlender
//    Name, eine doppelte fig_id oder ein Objekt statt Text erst an NOT NULL/UNIQUE
//    bzw. am SQLite-Binding als 500, und ein String statt Liste würde Zeichen für
//    Zeichen als Eigenschaft gespeichert. Textfelder und Längen teilen sich die
//    Regeln mit dem Steckbrief-PATCH (patch.js#checkTextField). Eine fehlende oder
//    leere Liste löschte jede Figur samt CASCADE — leeren nur mit `allow_empty`.
//
// 2. `checkCatalogIdentity` (liest die DB): Identität. Die fig_id vergibt jede
//    Komplettanalyse neu; ein Body, der vor dem Lauf geladen wurde, adressiert danach
//    mit derselben fig_id eine andere Figur. Trägt eine Figur ihre `row_id` (aus GET),
//    muss die fig_id noch auf diese Zeile zeigen, sonst 409 FIGURE_CHANGED (wie
//    `expect_id` an PATCH/Schulweg/Stationen, routes/figure-expect.js). Ohne `row_id`
//    gilt die fig_id wie bisher. Ausserdem gehören die Präfixe, unter denen save.js
//    Figuren parkt ('orphan_'/'man_'/'kept_'/'tmp_' || id), der Figur, die sie trägt:
//    eine neue Figur mit so einer ID kollidierte beim nächsten Parken an
//    UNIQUE(book_id, fig_id, user_email) und brächte den Speicherlauf zum Abbruch.
//    Synchron direkt vor saveFigurenToDb aufrufen (kein await dazwischen).

const { db } = require('../connection');
const { PATCHABLE_FIELDS, invalidValue, checkTextField } = require('./patch');
require('../migrations');

const RESERVED_FIG_ID = /^(orphan|man|kept|tmp)_\d+$/;
// Weitere Textfelder des Katalogs (nicht im Steckbrief-PATCH).
const EXTRA_TEXT_MAX = { erste_erwaehnung: 400 };
// Listen, die save.js liest: eigenschaften → figure_tags, beziehungen → figure_relations,
// schluesselzitate/kapitel/weitere_namen → JSON bzw. Namensauflösung.
const ARRAY_FIELDS = ['eigenschaften', 'beziehungen', 'schluesselzitate', 'kapitel', 'weitere_namen'];
const TAG_MAX = 200;
const REL_TYP_MAX = 60;
const REL_TEXT_MAX = 4000;

const _isScalar = (v) => v == null || typeof v === 'string' || typeof v === 'number';

function _checkRelation(bz) {
  if (!bz || typeof bz !== 'object' || Array.isArray(bz)) return invalidValue('beziehungen', 'object');
  if (typeof bz.typ !== 'string' || !bz.typ.trim() || bz.typ.length > REL_TYP_MAX) {
    return invalidValue('beziehungen.typ', `string, 1–${REL_TYP_MAX}`);
  }
  if (typeof bz.figur_id !== 'string' || !bz.figur_id.trim()) return invalidValue('beziehungen.figur_id', 'string');
  if (bz.beschreibung != null && (typeof bz.beschreibung !== 'string' || bz.beschreibung.length > REL_TEXT_MAX)) {
    return invalidValue('beziehungen.beschreibung', `string ≤ ${REL_TEXT_MAX}, null`);
  }
  if (!_isScalar(bz.machtverhaltnis)) return invalidValue('beziehungen.machtverhaltnis', 'number, string, null');
  if (bz.belege != null && !Array.isArray(bz.belege)) return invalidValue('beziehungen.belege', 'array, null');
  return null;
}

function _checkFigure(f) {
  for (const k of Object.keys(PATCHABLE_FIELDS)) {
    if (k === 'name') continue; // eigene Prüfung (NAME_REQUIRED)
    const r = checkTextField(k, f[k]);
    if (r.error) return r.error;
  }
  if (f.name.length > PATCHABLE_FIELDS.name) return invalidValue('name', `≤ ${PATCHABLE_FIELDS.name}`, 'tooLong');
  for (const [k, max] of Object.entries(EXTRA_TEXT_MAX)) {
    if (f[k] != null && (typeof f[k] !== 'string' || f[k].length > max)) return invalidValue(k, `string ≤ ${max}, null`);
  }
  for (const k of ARRAY_FIELDS) {
    if (f[k] != null && !Array.isArray(f[k])) return invalidValue(k, 'array');
  }
  for (const t of f.eigenschaften || []) {
    if (typeof t !== 'string' || t.length > TAG_MAX) return invalidValue('eigenschaften', `string ≤ ${TAG_MAX}`);
  }
  for (const bz of f.beziehungen || []) {
    const e = _checkRelation(bz);
    if (e) return e;
  }
  if (f.arc != null && typeof f.arc !== 'string' && (typeof f.arc !== 'object' || Array.isArray(f.arc))) {
    return invalidValue('arc', 'object, string, null');
  }
  if (f.ist_erzaehler != null && typeof f.ist_erzaehler !== 'boolean' && f.ist_erzaehler !== 0 && f.ist_erzaehler !== 1) {
    return invalidValue('ist_erzaehler', 'true, false');
  }
  if (f.row_id != null && !(Number.isInteger(f.row_id) && f.row_id > 0)) return invalidValue('row_id', 'integer > 0, null');
  return null;
}

/** Form-Prüfung des Katalog-PUT-Bodys. null = gültig, sonst die 400-Antwort. */
function validateCatalogFiguren(figuren, allowEmpty = false) {
  if (!Array.isArray(figuren)) return invalidValue('figuren', 'array');
  if (!figuren.length && !allowEmpty) return invalidValue('figuren', '≥ 1', 'empty');
  const seen = new Set();
  for (const f of figuren) {
    if (!f || typeof f !== 'object' || Array.isArray(f)) return invalidValue('figuren', 'object');
    const id = typeof f.id === 'string' ? f.id.trim() : '';
    if (!id) return { error_code: 'ID_REQUIRED' };
    if (typeof f.name !== 'string' || !f.name.trim()) return { error_code: 'NAME_REQUIRED', params: { id } };
    if (seen.has(id)) return { error_code: 'INVALID_VALUE', params: { field: 'id', reason: 'duplicate', allowed: 'unique', id } };
    seen.add(id);
    const e = _checkFigure(f);
    if (e) return { ...e, params: { ...e.params, id } };
  }
  return null;
}

/** Identitäts-Prüfung gegen den Bestand (Buch + User). null = weiter, sonst
 *  `{ status, body }` (400 reservierte ID, 409 FIGURE_CHANGED). */
function checkCatalogIdentity(bookId, userEmail, figuren) {
  const rows = db.prepare('SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email IS ?')
    .all(bookId, userEmail || null);
  const byFigId = new Map(rows.map(r => [r.fig_id, r.id]));
  const liveRows = new Set(rows.map(r => r.id));
  for (const f of figuren) {
    const rowId = byFigId.get(f.id);
    if (RESERVED_FIG_ID.test(f.id) && rowId == null) {
      return { status: 400, body: { error_code: 'INVALID_VALUE', params: { field: 'id', reason: 'reserved', allowed: '≠ orphan_N, man_N, kept_N, tmp_N', id: f.id } } };
    }
    // Konflikt: die fig_id zeigt jetzt auf eine andere Zeile, oder die Zeile lebt
    // unter einer anderen fig_id weiter (sonst legte der Save eine Dublette an und
    // löschte das Original samt Referenzen). Ist die Zeile ganz weg, legt der Save
    // die Figur neu an wie ohne row_id (Wiederherstellen eines Katalog-Stands).
    if (f.row_id != null && f.row_id !== rowId && (rowId != null || liveRows.has(f.row_id))) {
      return { status: 409, body: { error_code: 'FIGURE_CHANGED', params: { id: f.id } } };
    }
  }
  return null;
}

module.exports = { validateCatalogFiguren, checkCatalogIdentity, RESERVED_FIG_ID };
