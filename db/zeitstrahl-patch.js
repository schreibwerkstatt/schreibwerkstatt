'use strict';
// Ereignis-granulare Pflege (`PATCH /figures/zeitstrahl/:book_id/:event_id`): der
// Autor korrigiert ein Ereignis des konsolidierten Zeitstrahls in der
// Ereignisse-Karte. Muster: db/figures/patch.js (Steckbrief).
//
// Nur die uebergebenen Felder; Kapitel-, Abschnitts- und Figurenanker bleiben
// unberuehrt. Tatsaechlich geaenderte Felder landen in `manual_fields`
// (`manually_edited` = «mindestens eines») — die Komplettanalyse laesst genau diese
// stehen (db/zeitstrahl.js#saveZeitstrahlEvents). Beim ersten Bearbeiten sichert der Pfad `ki_key`, den
// Vergleichsschluessel des bisherigen (= KI-)Stands: an ihm erkennt die naechste
// Analyse ihr eigenes Ereignis wieder und legt kein Doppel neben die gepflegte
// Zeile.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { parseEventDateInput } = require('../lib/event-date-input');
const { EVENT_SUBTYP_WL } = require('./event-subtyp');
const { EVENT } = require('./manual-fields');
require('./migrations');

// Feld → Maximallaenge (Text) bzw. erlaubte Werte (Schluessel). `datum` ist das
// Datum selbst (→ Datums-Spalten), `datum_label` der Wortlaut im Text: ein aus dem
// Kontext abgeleitetes Jahr steht nicht im Wortlaut und darf mit ihm nicht verschwinden.
const TEXT_FIELDS = { ereignis: 1000, datum: 100, datum_label: 100, bedeutung: 2000 };
const KEY_FIELDS = { typ: new Set(['persoenlich', 'extern']), subtyp: EVENT_SUBTYP_WL };

/** Prueft den PATCH-Body. Liefert `{ fields }` (getrimmt, '' → null) oder
 *  `{ error: { error_code, field?, reason? } }`. */
function validateEventPatch(body) {
  const src = body && typeof body === 'object' && body.fields && typeof body.fields === 'object'
    ? body.fields : null;
  if (!src || Array.isArray(src)) return { error: { error_code: 'INVALID_VALUE', field: 'fields' } };
  const fields = {};
  for (const [k, v] of Object.entries(src)) {
    if (v != null && typeof v !== 'string') return { error: { error_code: 'INVALID_VALUE', field: k } };
    const t = v == null ? '' : v.trim();
    if (TEXT_FIELDS[k]) {
      if (t.length > TEXT_FIELDS[k]) return { error: { error_code: 'INVALID_VALUE', field: k, reason: 'tooLong' } };
      fields[k] = t || null;
    } else if (KEY_FIELDS[k]) {
      if (!KEY_FIELDS[k].has(t)) return { error: { error_code: 'INVALID_VALUE', field: k } };
      fields[k] = t;
    } else {
      return { error: { error_code: 'INVALID_VALUE', field: k, reason: 'unknown' } };
    }
  }
  if (!Object.keys(fields).length) return { error: { error_code: 'INVALID_VALUE', field: 'fields', reason: 'empty' } };
  if ('ereignis' in fields && !fields.ereignis) return { error: { error_code: 'EVENT_TEXT_REQUIRED' } };
  if (fields.datum && !parseEventDateInput(fields.datum)) return { error: { error_code: 'EVENT_DATE_UNREADABLE' } };
  return { fields };
}

const _txt = (x) => (x == null || x === '' ? null : String(x));

const DATUM_COLS = ['datum_year', 'datum_month', 'datum_day',
  'datum_ende_year', 'datum_ende_month', 'datum_ende_day', 'story_tag', 'datum_unsicher'];

// Datumsfeld → alle Datums-Spalten; leer = ohne Datum.
function _datumColumns(text) {
  const p = text ? parseEventDateInput(text) : null;
  return Object.fromEntries(DATUM_COLS.map(c => [c, p?.[c] ?? (c === 'datum_unsicher' ? 0 : null)]));
}

/** Schreibt die validierten `fields` auf das Ereignis (Buch, User).
 *  `groupKey` = cards/ereignisse/model.js#eventGroupKey (vom Aufrufer ueber die
 *  ESM-Bruecke geladen). Rueckgabe: null (nicht gefunden) oder `{ id, changed }`. */
function patchZeitstrahlEvent(bookId, userEmail, eventId, fields, groupKey) {
  return db.transaction(() => {
    const prev = db.prepare(
      'SELECT * FROM zeitstrahl_events WHERE id = ? AND book_id = ? AND user_email = ?'
    ).get(eventId, bookId, userEmail || '');
    if (!prev) return null;
    const datum = 'datum' in fields ? _datumColumns(fields.datum) : null;
    const changed = Object.keys(fields).filter(k => {
      if (k === 'datum') return DATUM_COLS.some(c => (prev[c] ?? null) !== datum[c]);
      if (k === 'datum_label') return _txt(prev.datum_label || prev.datum) !== _txt(fields[k]);
      return _txt(prev[k]) !== _txt(fields[k]);
    });
    if (!changed.length) return { id: prev.id, changed };
    const cols = {};
    for (const k of changed) {
      if (k === 'datum') Object.assign(cols, datum);
      // Spalte `datum` (NOT NULL) ist die Original-Notation, Rueckfall des Labels.
      else if (k === 'datum_label') { cols.datum_label = fields[k]; cols.datum = fields[k] || ''; }
      else cols[k] = fields[k];
    }
    // ki_key nur beim ersten Bearbeiten: solange die Zeile ungepflegt war, IST sie
    // der KI-Stand. Danach bleibt der Schluessel, auch wenn der Autor weiter aendert.
    if (!prev.manually_edited && prev.ki_key == null) cols.ki_key = groupKey(prev);
    // Datum und Wortlaut sind gemeinsam geschuetzt (`datum_label` steht fuer beide).
    const geschuetzt = changed.map(k => (k === 'datum' ? 'datum_label' : k));
    cols.manual_fields = EVENT.serialize([...EVENT.fieldSet(prev), ...geschuetzt]);
    const sets = Object.keys(cols).map(k => `${k} = @${k}`);
    db.prepare(`UPDATE zeitstrahl_events SET ${sets.join(', ')},
        manually_edited = 1, updated_at = ${NOW_ISO_SQL}
      WHERE id = @id`).run({ ...cols, id: prev.id });
    return { id: prev.id, changed };
  })();
}

function _ownRow(bookId, userEmail, eventId) {
  return db.prepare(
    'SELECT id, manually_edited FROM zeitstrahl_events WHERE id = ? AND book_id = ? AND user_email = ?'
  ).get(eventId, bookId, userEmail || '');
}

/** Bearbeitung verwerfen: Schutz und `ki_key` geleert — die naechste
 *  Komplettanalyse ersetzt die Zeile wie jede KI-Zeile. Rueckgabe: 'ok' |
 *  'not_found' | 'not_manual'. */
function resetZeitstrahlEvent(bookId, userEmail, eventId) {
  const row = _ownRow(bookId, userEmail, eventId);
  if (!row) return 'not_found';
  if (!row.manually_edited) return 'not_manual';
  db.prepare(`UPDATE zeitstrahl_events SET manually_edited = 0, manual_fields = NULL, ki_key = NULL,
      updated_at = ${NOW_ISO_SQL} WHERE id = ?`).run(row.id);
  return 'ok';
}

/** Vom Autor bearbeitetes Ereignis loeschen (Bruecken per CASCADE). KI-Zeilen
 *  nicht: die naechste Analyse legte sie wieder an. Rueckgabe wie oben. */
function deleteZeitstrahlEvent(bookId, userEmail, eventId) {
  const row = _ownRow(bookId, userEmail, eventId);
  if (!row) return 'not_found';
  if (!row.manually_edited) return 'not_manual';
  db.prepare('DELETE FROM zeitstrahl_events WHERE id = ?').run(row.id);
  return 'ok';
}

module.exports = { validateEventPatch, patchZeitstrahlEvent, resetZeitstrahlEvent, deleteZeitstrahlEvent };
