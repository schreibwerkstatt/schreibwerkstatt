'use strict';
// Vom Autor bearbeitete Zeitstrahl-Ereignisse gegen den Stand einer neuen Analyse: welches
// ihrer Ereignisse ist welche gepflegte Zeile, und was daran darf sie nachführen. Läuft in
// der Transaktion von ./zeitstrahl.js#saveZeitstrahlEvents.
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { EVENT } = require('./manual-fields');

const DATUM_COLS = ['datum_label', 'datum_year', 'datum_month', 'datum_day',
  'datum_ende_year', 'datum_ende_month', 'datum_ende_day', 'story_tag', 'datum_unsicher'];

/** VOR dem Ersetzen der KI-Zeilen aufrufen. Zugeordnet wird über den gesicherten KI-Stand
 *  (`ki_key`), dann über den heutigen Stand der Zeile, zuletzt über den Text allein: die
 *  Analyse hat das Ereignis umdatiert. Letzteres nur, wenn es eindeutig ist und dieses
 *  Ereignis nicht schon vorher als eigene KI-Zeile neben der gepflegten stand.
 *  @returns {Map<number, { row, erster: boolean, kiKey?: string }>} Index → gepflegte Zeile;
 *    `erster`: dieses Ereignis bestimmt die Werte, weitere Treffer liefern nur Anker */
function matchCuratedEvents(bookId, email, ereignisse, daten, groupKey) {
  const out = new Map();
  const alle = db.prepare('SELECT * FROM zeitstrahl_events WHERE book_id = ? AND user_email = ? ORDER BY sort_order, id').all(bookId, email);
  const curated = alle.filter(r => r.manually_edited);
  if (!curated.length) return out;
  const keys = ereignisse.map((ev, i) => groupKey({ ...ev, ...daten[i] }));
  const belegt = new Set();
  const nimm = (i, row, kiKey) => { out.set(i, { row, erster: !belegt.has(row.id), kiKey }); belegt.add(row.id); };
  for (const keyOf of [r => r.ki_key, groupKey]) {
    const byKey = new Map(curated.map(r => [keyOf(r), r]));
    keys.forEach((k, i) => { if (!out.has(i) && byKey.has(k)) nimm(i, byKey.get(k)); });
  }
  const vorher = new Set(alle.filter(r => !r.manually_edited).map(groupKey));
  const kandidaten = new Map();
  for (const r of curated.filter(x => !belegt.has(x.id))) {
    const ki = r.ki_key || groupKey(r);
    for (let i = 0; i < keys.length; i++) {
      // «|text» ist die Texthälfte des Schlüssels.
      if (out.has(i) || vorher.has(keys[i]) || !ki.endsWith(groupKey({ ereignis: ereignisse[i].ereignis }))) continue;
      kandidaten.set(i, [...(kandidaten.get(i) || []), r]);
    }
  }
  const jeZeile = new Map();
  for (const rows of kandidaten.values()) for (const r of rows) jeZeile.set(r.id, (jeZeile.get(r.id) || 0) + 1);
  for (const [i, rows] of kandidaten) if (rows.length === 1 && jeZeile.get(rows[0].id) === 1) nimm(i, rows[0], keys[i]);
  return out;
}

/** Ungeschützte Felder auf den Stand der Analyse bringen und die Anker der Zeile leeren (der
 *  Aufrufer setzt sie neu). Ein leerer Wert ersetzt den bekannten nicht. */
function refreshCuratedEvent({ row, erster, kiKey }, ev, sd, sortOrder) {
  if (!erster) return;
  const manual = EVENT.fieldSet(row);
  const cols = { sort_order: sortOrder };
  if (kiKey) cols.ki_key = kiKey;
  if (!manual.has('ereignis') && ev.ereignis) cols.ereignis = ev.ereignis;
  if (!manual.has('typ') && ev.typ) cols.typ = ev.typ;
  if (!manual.has('subtyp') && ev.subtyp) cols.subtyp = sd.subtyp;
  if (!manual.has('bedeutung') && ev.bedeutung) cols.bedeutung = ev.bedeutung;
  if (!manual.has('datum_label') && (ev.datum || sd.datum_label || sd.datum_year != null || sd.story_tag != null)) {
    cols.datum = ev.datum || sd.datum_label || '';
    for (const c of DATUM_COLS) cols[c] = sd[c];
  }
  db.prepare(`UPDATE zeitstrahl_events SET ${Object.keys(cols).map(c => `${c} = @${c}`).join(', ')}, updated_at = ${NOW_ISO_SQL} WHERE id = @id`)
    .run({ ...cols, id: row.id });
  for (const t of ['chapters', 'pages', 'figures']) db.prepare(`DELETE FROM zeitstrahl_event_${t} WHERE event_id = ?`).run(row.id);
}

module.exports = { matchCuratedEvents, refreshCuratedEvent };
