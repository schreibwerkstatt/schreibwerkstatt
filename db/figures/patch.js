// Figur-granulare Katalog-Pflege (`PATCH /figures/:book_id/:fig_id`): der Autor
// korrigiert einzelne Stammdaten einer Figur in der Figurenkarte (Steckbrief).
//
// Anders als der Katalog-PUT (`saveFigurenToDb`, Modus figId) ersetzt der PATCH
// nicht den ganzen Katalog — er schreibt nur die uebergebenen Felder dieser einen
// Figur. Beziehungen, Eigenschaften, Kapitel-Auftritte und alle Referenzen bleiben
// unberuehrt; ein zweiter Tab mit einem aelteren Katalogstand kann so nichts
// zuruecksetzen.
//
// Tatsaechlich geaenderte Felder landen in `manual_fields` (./fields.js): die Analyse
// laesst genau sie stehen (docs/komplett.md). `verstorben`/`todestag` liefert die
// Analyse nie, sie brauchen keinen Schutz. «Analyse-Werte uebernehmen»
// (restoreFigureAnalysis) gibt Felder wieder frei.
//
// Umbenennen (Name oder Kurzname) haengt den alten Wert als Alias an
// (figure_aliases, db/figures/aliases.js): der Text sagt bis zum Nachziehen noch
// «Anna». Der Erwaehnungs-Scan zaehlt den Alias weiter, und der Cross-Run-Abgleich
// der naechsten Komplettanalyse ordnet «Anna» im Text dieser Figur zu. Kein Alias,
// wenn eine andere Figur des Buchs so heisst — der Name gehoert dann ihr.

const { db } = require('../connection');
const { NOW_ISO_SQL } = require('../now');
const { addFreeFigureAliases } = require('./aliases');
const { isRealRufname } = require('../../public/js/shared/figure-described.js');
const { FIG_MANUAL_FIELDS, KI_COL, manualFieldSet, expandFields, parseKiWerte, protectFields, protectionColumns } = require('./fields');
require('../migrations');

// Feld → Maximallaenge. Bewusst nur Stammdaten des Steckbriefs (Teilmenge von
// fields.js#CURATED_FIELDS); der strukturierte Bogen (`arc`) und die Eigenschaften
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

function _update(id, cols) {
  db.prepare(`UPDATE figures SET ${Object.keys(cols).map(k => `${k} = @${k}`).join(', ')}, updated_at = ${NOW_ISO_SQL}
     WHERE id = @id`).run({ ...cols, id });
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
    const cols = { ...Object.fromEntries(changed.map(k => [k, fields[k]])),
      ...protectFields(prev, changed.filter(k => FIG_MANUAL_FIELDS.includes(k))) };
    // «ohne Eigennamen» galt dem alten Namen und gilt nicht neben einem echten Rufnamen.
    if (changed.includes('name') || (changed.includes('kurzname') && isRealRufname(fields.kurzname, null))) cols.namenlos = null;
    _update(prev.id, cols);
    const oldNames = ['name', 'kurzname'].filter(k => changed.includes(k)).map(k => prev[k]);
    // Nach dem Update: addFigureAliases uebergeht Namen, die der neuen Name/Kurzname schon sind.
    const aliasesAdded = addFreeFigureAliases(prev.id, prev.book_id, prev.user_email, oldNames);
    return {
      id: prev.id, changed, aliasesAdded,
      nameChanged: changed.includes('name') || changed.includes('kurzname'),
    };
  })();
}

/** Prueft `fields` des Uebernehmens: null (alle) oder eine Liste geschuetzter Feldnamen. */
function validateRestoreFields(raw) {
  if (raw == null) return { fields: null };
  if (!Array.isArray(raw) || !raw.length || raw.some(f => !FIG_MANUAL_FIELDS.includes(f))) {
    return { error: invalidValue('fields', FIG_MANUAL_FIELDS.join(', ')) };
  }
  return { fields: raw };
}

/** «Analyse-Werte uebernehmen»: hebt den Schutz der Felder auf (`fields` oder alle) und setzt
 *  sie auf den letzten Analysewert, wo einer bekannt ist. Ohne bekannten Wert bleibt der
 *  aktuelle stehen, bis der naechste Lauf ihn liefert. Ein ersetzter Name wird Alias: der
 *  Text kann ihn inzwischen tragen.
 *  Rueckgabe: null (nicht gefunden), `{ conflict: true }` (andere Zeile), `{ noAnalysis: true }`
 *  (die Analyse hat die Figur nie gefunden) oder `{ id, restored, unprotected, nameChanged }`. */
function restoreFigureAnalysis(bookId, userEmail, figId, fields, { expectId = null } = {}) {
  return db.transaction(() => {
    const prev = db.prepare(
      'SELECT * FROM figures WHERE fig_id = ? AND book_id = ? AND user_email IS ?'
    ).get(figId, bookId, userEmail || null);
    if (!prev) return null;
    if (expectId != null && prev.id !== expectId) return { conflict: true };
    if (prev.ki_name == null) return { noAnalysis: true };
    const manual = manualFieldSet(prev);
    const werte = parseKiWerte(prev);
    const wanted = expandFields(fields || [...manual]).filter(f => manual.has(f));
    const cols = {}, restored = [];
    for (const f of wanted) {
      manual.delete(f);
      const ki = KI_COL[f] ? prev[KI_COL[f]] : werte[f];
      if (ki == null) continue;
      if (f === 'eigenschaften') {
        db.prepare('DELETE FROM figure_tags WHERE figure_id = ?').run(prev.id);
        const ins = db.prepare('INSERT OR IGNORE INTO figure_tags (figure_id, tag) VALUES (?, ?)');
        for (const t of ki) ins.run(prev.id, t);
      } else if (_txt(ki) === _txt(prev[f])) continue;
      else cols[f] = ki;
      if (f !== 'arc') restored.push(f);
    }
    if ('name' in cols) cols.namenlos = null;
    if (wanted.length) _update(prev.id, { ...cols, ...protectionColumns(manual, werte) });
    const names = ['name', 'kurzname'].filter(k => k in cols);
    addFreeFigureAliases(prev.id, prev.book_id, prev.user_email, names.map(k => prev[k]));
    return { id: prev.id, restored, unprotected: wanted.filter(f => f !== 'arc'), nameChanged: names.length > 0 };
  })();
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
  PATCHABLE_FIELDS, validateFigurePatch, patchFigure, validateRestoreFields, restoreFigureAnalysis, deleteStaleFigures,
  invalidValue, checkTextField,
};
