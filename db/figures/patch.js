// Figur-granulare Katalog-Pflege (`PATCH /figures/:book_id/:fig_id`): der Autor
// korrigiert einzelne Stammdaten einer Figur in der Figurenkarte (Steckbrief).
//
// Anders als der Katalog-PUT (`saveFigurenToDb`, Modus figId) ersetzt der PATCH
// nicht den ganzen Katalog — er schreibt nur die uebergebenen Felder dieser einen
// Figur. Beziehungen, Eigenschaften, Kapitel-Auftritte und alle Referenzen bleiben
// unberuehrt; ein zweiter Tab mit einem aelteren Katalogstand kann so nichts
// zuruecksetzen.
//
// Eine tatsaechliche Aenderung setzt `manually_edited = 1` (Autorenpflege schlaegt
// Analyse, docs/komplett.md). Vor dem Umschalten werden die `ki_*`-Vergleichswerte
// aus dem bisherigen Stand gesichert, falls sie fehlen: solange die Figur
// ungepflegt war, IST ihr Katalogwert der Analysewert — nach dem Umschalten misst
// der Cross-Run-Abgleich gegen genau diesen Wert, nicht gegen die Korrektur.
//
// Umbenennen (Name oder Kurzname) haengt den alten Wert als Alias an
// (figure_aliases, db/figures/aliases.js): der Text sagt bis zum Nachziehen noch
// «Anna». Der Erwaehnungs-Scan zaehlt den Alias weiter, und der Cross-Run-Abgleich
// der naechsten Komplettanalyse ordnet «Anna» im Text dieser Figur zu. Kein Alias,
// wenn eine andere Figur des Buchs so heisst — der Name gehoert dann ihr.

const { db } = require('../connection');
const { NOW_ISO_SQL } = require('../now');
const { normName } = require('../../lib/name-normalize');
const { addFigureAliases } = require('./aliases');
require('../migrations');

// Feld → Maximallaenge. Bewusst nur Stammdaten des Steckbriefs (Teilmenge von
// save.js#CURATED_FIELDS); der strukturierte Bogen (`arc`) und die Eigenschaften
// laufen weiter ueber den Katalog-PUT.
const PATCHABLE_FIELDS = {
  name: 200, kurzname: 200, typ: 40, geschlecht: 60, geburtstag: 100, beruf: 200,
  rolle: 400, wohnadresse: 400, praesenz: 40, sozialschicht: 40,
  todestag: 100,
  aeusseres: 4000, stimme: 4000, hintergrund: 4000, beschreibung: 4000,
  motivation: 4000, konflikt: 4000, entwicklung: 4000,
};
// Schluessel-Felder: das Frontend waehlt aus einer festen Liste (Combobox);
// serverseitig nur die Form pruefen — die Listen sind SSoT im Browser-Bundle
// (figur-typen.js, i18n figuren.praesenz.* / figuren.schicht.*).
const KEY_FIELDS = new Set(['typ', 'praesenz', 'sozialschicht']);
// Ja/Nein-Felder (Wert true/false, gespeichert als 0/1): die Ich-Erzählstimme
// (figures.ist_erzaehler, Migration 361) — die Analyse setzt sie, der Autor korrigiert —
// und `verstorben` (Migration 427), das nur der Autor setzt.
const FLAG_FIELDS = new Set(['ist_erzaehler', 'verstorben']);
const KEY_RE = /^[a-z_]*$/;

// Fehlerantwort im Vertragsformat: Details unter `params` (tErrorRaw in
// public/js/i18n.js liest nur dort). `allowed` fuellt den Platzhalter von
// error.INVALID_VALUE sprachneutral (Feldliste, Typ, Laenge).
function invalidValue(field, allowed, reason) {
  return { error_code: 'INVALID_VALUE', params: reason ? { field, reason, allowed } : { field, allowed } };
}
const ALLOWED_TEXT = 'string, null';
const ALLOWED_KEY = 'a–z, _';
const ALLOWED_FLAG = 'true, false';
const allowedLen = (max) => `≤ ${max}`;

/** Prueft ein Textfeld der Stammdaten (`k` aus PATCHABLE_FIELDS) — geteilt mit dem
 *  Katalog-PUT (catalog-validate.js). Liefert `{ value }` (getrimmt, '' → null)
 *  oder `{ error }`. */
function checkTextField(k, v, field = k) {
  const max = PATCHABLE_FIELDS[k];
  if (v != null && typeof v !== 'string') return { error: invalidValue(field, ALLOWED_TEXT) };
  const t = v == null ? '' : v.trim();
  if (t.length > max) return { error: invalidValue(field, allowedLen(max), 'tooLong') };
  if (KEY_FIELDS.has(k) && !KEY_RE.test(t)) return { error: invalidValue(field, ALLOWED_KEY) };
  return { value: t || null };
}

/** Prueft den PATCH-Body. Liefert `{ fields }` (normalisiert: getrimmt, '' → null)
 *  oder `{ error: { error_code, params? } }`. */
function validateFigurePatch(body) {
  const src = body && typeof body === 'object' && body.fields && typeof body.fields === 'object'
    ? body.fields : null;
  if (!src || Array.isArray(src)) return { error: invalidValue('fields', 'object') };
  const fields = {};
  for (const [k, v] of Object.entries(src)) {
    if (FLAG_FIELDS.has(k)) {
      if (typeof v !== 'boolean') return { error: invalidValue(k, ALLOWED_FLAG) };
      fields[k] = v ? 1 : 0;
      continue;
    }
    // Object.hasOwn: «toString», «constructor», «__proto__» stehen sonst im
    // Prototyp und gingen als Spaltenname ins UPDATE (SQL-Fehler → 500).
    if (!Object.hasOwn(PATCHABLE_FIELDS, k)) {
      return { error: invalidValue(k, [...Object.keys(PATCHABLE_FIELDS), ...FLAG_FIELDS].join(', '), 'unknown') };
    }
    const r = checkTextField(k, v);
    if (r.error) return r;
    fields[k] = r.value;
  }
  if (!Object.keys(fields).length) return { error: invalidValue('fields', '≥ 1', 'empty') };
  if ('name' in fields && !fields.name) return { error: { error_code: 'NAME_REQUIRED' } };
  // Todesdatum und Schalter sagen dasselbe: ein Datum heisst verstorben, «nicht
  // verstorben» nimmt das Datum mit. Kommen beide, gewinnt das Datum.
  if (fields.todestag) fields.verstorben = 1;
  else if (fields.verstorben === 0) fields.todestag = null;
  return { fields };
}

const _txt = (x) => (x == null || x === '' ? null : String(x));

/** Schreibt die validierten `fields` auf die Figur (fig_id, Buch, User).
 *  `expectId` (optional, figures.id): Vorbedingung «noch dieselbe Figur» — die
 *  fig_id vergibt jede Komplettanalyse neu; zeigt sie jetzt auf eine andere Zeile,
 *  wird nichts geschrieben (routes/figure-expect.js).
 *  Rueckgabe: null (nicht gefunden), `{ conflict: true }` (andere Zeile) oder
 *  `{ id, changed: [feld], nameChanged }`. */
function patchFigure(bookId, userEmail, figId, fields, { expectId = null } = {}) {
  return db.transaction(() => {
    const prev = db.prepare(
      'SELECT * FROM figures WHERE fig_id = ? AND book_id = ? AND user_email IS ?'
    ).get(figId, bookId, userEmail || null);
    if (!prev) return null;
    if (expectId != null && prev.id !== expectId) return { conflict: true };
    const changed = Object.keys(fields).filter(k => _txt(prev[k]) !== _txt(fields[k]));
    if (!changed.length) return { id: prev.id, changed, nameChanged: false };
    const sets = changed.map(k => `${k} = @${k}`);
    // RHS-Spalten lesen den Stand VOR dem Update: die ki_*-Sicherung nimmt also den
    // bisherigen (= Analyse-)Wert, nicht die Korrektur.
    db.prepare(`
      UPDATE figures SET ${sets.join(', ')},
        ki_name       = CASE WHEN manually_edited = 0 THEN COALESCE(ki_name, name) ELSE ki_name END,
        ki_geschlecht = CASE WHEN manually_edited = 0 THEN COALESCE(ki_geschlecht, geschlecht) ELSE ki_geschlecht END,
        ki_geburtstag = CASE WHEN manually_edited = 0 THEN COALESCE(ki_geburtstag, geburtstag) ELSE ki_geburtstag END,
        manually_edited = 1,
        updated_at = ${NOW_ISO_SQL}
      WHERE id = @id`).run({ ...Object.fromEntries(changed.map(k => [k, fields[k]])), id: prev.id });
    const oldNames = ['name', 'kurzname'].filter(k => changed.includes(k)).map(k => prev[k]);
    const aliasesAdded = oldNames.length ? _aliasOldNames(prev, oldNames) : [];
    return {
      id: prev.id, changed, aliasesAdded,
      nameChanged: changed.includes('name') || changed.includes('kurzname'),
    };
  })();
}

/** Alte Namen der Figur `prev` als Alias anhaengen — ausser eine andere Figur
 *  desselben Buchs/Users traegt den Namen als Name oder Kurzname. Laeuft in der
 *  Transaktion von patchFigure, NACH dem Update (addFigureAliases uebergeht Namen,
 *  die der neuen Name/Kurzname schon sind). */
function _aliasOldNames(prev, oldNames) {
  const taken = new Set();
  const others = db.prepare(
    'SELECT name, kurzname FROM figures WHERE book_id = ? AND user_email IS ? AND id != ?'
  ).all(prev.book_id, prev.user_email ?? null, prev.id);
  for (const o of others) for (const n of [o.name, o.kurzname]) if (n) taken.add(normName(n));
  const free = oldNames.filter(n => n && !taken.has(normName(n)));
  return free.length ? addFigureAliases(prev.id, prev.book_id, free) : [];
}

/** Bulk-Cleanup (Danger-Zone, DELETE /figures/:book_id/stale): alle STALE Figuren
 *  eines Buchs/Users loeschen; aktive bleiben. CASCADE raeumt die Bridges mit.
 *  Gibt die geloeschten INTEGER-PKs zurueck (fuer den Suchindex). Muster
 *  db/locations-edit.js#deleteStaleLocations. */
function deleteStaleFigures(bookId, userEmail) {
  const ids = db.prepare('SELECT id FROM figures WHERE book_id = ? AND user_email IS ? AND stale = 1')
    .all(bookId, userEmail || null).map(r => r.id);
  db.transaction(() => {
    const del = db.prepare('DELETE FROM figures WHERE id = ?');
    for (const id of ids) del.run(id);
  })();
  return ids;
}

module.exports = {
  PATCHABLE_FIELDS, validateFigurePatch, patchFigure, deleteStaleFigures,
  invalidValue, checkTextField,
};
