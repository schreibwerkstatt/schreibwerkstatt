'use strict';
// «Stand» je Bereich der Komplettanalyse (`analysis_stand`): wann die KI ihn zuletzt
// vollständig ausgewertet hat (docs/komplett.md «Stand je Bereich»). Geschrieben nur am Ende
// eines Laufs, nie von einer Handänderung. Die Kontinuität hat ihren Stand in
// `continuity_checks`.
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');

const _set = db.prepare(`
  INSERT INTO analysis_stand (book_id, user_email, bereich, analysed_at, model, delta)
  VALUES (@bookId, @email, @bereich, ${NOW_ISO_SQL}, @model, COALESCE(@delta, 0))
  ON CONFLICT(book_id, user_email, bereich) DO UPDATE
    SET analysed_at = excluded.analysed_at, model = COALESCE(@model, model), delta = COALESCE(@delta, delta)`);

const _load = db.prepare(`
  SELECT bereich, analysed_at AS at, model, delta FROM analysis_stand WHERE book_id = ? AND user_email = ?`);

/** Stand der `bereiche` auf jetzt setzen.
 *  @param {string|null} o.model   null = kein KI-Call (nichts geändert): das bisherige bleibt
 *  @param {boolean|null} o.delta  null = ebenso */
function markAnalysed(bookId, userEmail, bereiche, { model = null, delta = null } = {}) {
  if (!userEmail || !bereiche.length) return;
  db.transaction(() => {
    for (const bereich of bereiche) {
      _set.run({ bookId: parseInt(bookId), email: userEmail, bereich, model, delta: delta == null ? null : Number(delta) });
    }
  })();
}

/** { [bereich]: { at, model, delta } } — ein fehlender Bereich wurde nie ausgewertet. */
function loadAnalysisStand(bookId, userEmail) {
  return Object.fromEntries(_load.all(parseInt(bookId), userEmail || '')
    .map(({ bereich, delta, ...r }) => [bereich, { ...r, delta: !!delta }]));
}

module.exports = { markAnalysed, loadAnalysisStand };
