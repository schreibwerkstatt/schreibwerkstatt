'use strict';
// Befunde der Beziehungsprüfung, die der Autor als Fehlalarm markiert hat
// (Migration 0426, Knöpfe in der Figuren-Karte). Ein Befund ist über Regel, Art der
// Quellen und seine Figuren (figures.id) wiedererkennbar, so übersteht die Marke die
// nächste Komplettanalyse. Ändert der Autor oder die Analyse den Beziehungstyp, ist
// es ein neuer Befund und er erscheint wieder.

const { db } = require('../connection');
require('../migrations');
const { NOW_ISO_SQL } = require('../now');
const { requireUserEmail } = require('../write-helpers');

/** Vergleichsschlüssel eines Befunds; `figurePks` = figures.id. */
const dismissalKey = ({ rule, signature, figurePks }) =>
  `${rule}|${signature}|${[...figurePks].sort((a, b) => a - b).join(',')}`;

// Vergleichsschlüssel → IDs der Marken. Marken, deren Figuren nicht mehr
// vollständig sind (Figur gelöscht oder zusammengeführt), bleiben aussen vor.
function _byKey(bookId, userEmail) {
  const rows = db.prepare(`
    SELECT d.id, d.rule, d.signature, d.figure_count, df.figure_id
      FROM relation_check_dismissals d
      JOIN relation_check_dismissal_figures df ON df.dismissal_id = d.id
     WHERE d.book_id = ? AND d.user_email = ?
  `).all(bookId, userEmail ?? null);
  const byId = new Map();
  for (const r of rows) {
    if (!byId.has(r.id)) byId.set(r.id, { ...r, figurePks: [] });
    byId.get(r.id).figurePks.push(r.figure_id);
  }
  const out = new Map();
  for (const d of byId.values()) {
    if (d.figurePks.length !== d.figure_count) continue;
    const key = dismissalKey(d);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(d.id);
  }
  return out;
}

function loadRelationDismissals(bookId, userEmail) {
  return new Set(_byKey(bookId, userEmail).keys());
}

/** Markiert einen Befund als Fehlalarm bzw. nimmt die Marke zurück. */
function setRelationDismissal(bookId, userEmail, finding, dismissed) {
  const email = requireUserEmail(userEmail, 'setRelationDismissal');
  const figurePks = [...new Set(finding.figurePks)];
  db.transaction(() => {
    const ids = _byKey(bookId, email).get(dismissalKey({ ...finding, figurePks })) || [];
    if (!dismissed) {
      for (const id of ids) db.prepare('DELETE FROM relation_check_dismissals WHERE id = ?').run(id);
      return;
    }
    if (ids.length) return;
    const id = db.prepare(`
      INSERT INTO relation_check_dismissals (book_id, user_email, rule, signature, figure_count, created_at)
      VALUES (?, ?, ?, ?, ?, ${NOW_ISO_SQL})
    `).run(bookId, email, finding.rule, finding.signature, figurePks.length).lastInsertRowid;
    const ins = db.prepare('INSERT INTO relation_check_dismissal_figures (dismissal_id, figure_id) VALUES (?, ?)');
    for (const pk of figurePks) ins.run(id, pk);
  })();
}

module.exports = { dismissalKey, loadRelationDismissals, setRelationDismissal };
