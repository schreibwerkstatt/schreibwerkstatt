'use strict';
// Persistenz des Innenlebens der Figuren (Job `figur-innenleben`, Tabellen Migration 443).
// Abgeleiteter Index wie db/figure-ages.js: ein Lauf ersetzt den Stand eines Buchs für
// die Figuren EINES Users als Ganzes, `figures` bleibt unberührt.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');

const MUSTER_ARTEN = ['abwehr', 'ausloeser', 'scham', 'koerpersprache'];
const WISSEN_ARTEN = ['weiss', 'irrtum', 'geheimnis', 'selbsttaeuschung'];

const _OWN = 'book_id = ? AND figure_id IN (SELECT id FROM figures WHERE book_id = ? AND user_email IS ?)';

// Abschnitte und Figuren können während des Laufs verschwinden: ein fehlendes Sprungziel
// wird NULL, eine fehlende Figur fällt weg — statt dass ein FK-Fehler den Lauf verwirft.
const _pageExists = db.prepare('SELECT 1 FROM pages WHERE page_id = ? AND book_id = ?');
const _figExists = db.prepare('SELECT 1 FROM figures WHERE id = ? AND book_id = ? AND user_email IS ?');

const _insFact = db.prepare(`INSERT INTO figure_inner_facts
  (figure_id, book_id, art, text, zitat, page_id, bis_page_id, sort_order) VALUES (?,?,?,?,?,?,?,?)`);
const _insView = db.prepare('INSERT INTO figure_views (figure_id, other_id, book_id, naehe, sicht) VALUES (?,?,?,?,?)');
const _insStep = db.prepare('INSERT INTO figure_view_steps (view_id, page_id, naehe, was, sort_order) VALUES (?,?,?,?,?)');
const _upsertScan = db.prepare(`INSERT INTO figure_inner_scans (book_id, user_email, scanned_at, model, figuren_total)
  VALUES (?, ?, COALESCE(?, ${NOW_ISO_SQL}), ?, ?)
  ON CONFLICT(book_id, user_email) DO UPDATE SET scanned_at = excluded.scanned_at,
    model = excluded.model, figuren_total = excluded.figuren_total`);

/**
 * @param {{ figuren: Array<{ figure_id, fakten: Array<{art,text,zitat,page_id,bis_page_id}>,
 *           sichten: Array<{other_id,naehe,sicht,verlauf:Array<{page_id,naehe,was}>}> }>,
 *           scan: { scanned_at, model, figuren_total } }} stand
 *   `scanned_at` = Zeitpunkt, zu dem der Lauf das Buch gelesen hat.
 */
const replaceFigureInner = db.transaction((bookId, userEmail, { figuren = [], scan = {} }) => {
  const em = userEmail || null;
  const page = (id) => (id != null && _pageExists.get(id, bookId) ? id : null);
  db.prepare(`DELETE FROM figure_inner_facts WHERE ${_OWN}`).run(bookId, bookId, em);
  db.prepare(`DELETE FROM figure_views WHERE ${_OWN}`).run(bookId, bookId, em);
  const n = { fakten: 0, sichten: 0 };
  for (const f of figuren) {
    if (!_figExists.get(f.figure_id, bookId, em)) continue;
    f.fakten.forEach((x, i) => {
      _insFact.run(f.figure_id, bookId, x.art, x.text, x.zitat, page(x.page_id), page(x.bis_page_id), i);
      n.fakten++;
    });
    for (const s of f.sichten) {
      if (!_figExists.get(s.other_id, bookId, em)) continue;
      const { lastInsertRowid } = _insView.run(f.figure_id, s.other_id, bookId, s.naehe ?? null, s.sicht);
      s.verlauf.forEach((v, i) => _insStep.run(lastInsertRowid, page(v.page_id), v.naehe ?? null, v.was, i));
      n.sichten++;
    }
  }
  _upsertScan.run(bookId, userEmail || '', scan.scanned_at || null, scan.model || null, scan.figuren_total || 0);
  return n;
});

function getFigureInnerScan(bookId, userEmail) {
  return db.prepare('SELECT scanned_at, model, figuren_total FROM figure_inner_scans WHERE book_id = ? AND user_email = ?')
    .get(bookId, userEmail || '') || null;
}

/**
 * Innenleben je Figur: Map<figures.id, { fig_id, muster, wissen, sichten }>.
 * `figureIds`: nur diese Figuren; ohne Angabe alle des Users im Buch.
 */
function listFigureInner(bookId, userEmail, figureIds = null) {
  const only = figureIds ? new Set(figureIds) : null;
  const out = new Map();
  const entry = (r) => {
    if (!out.has(r.figure_id)) out.set(r.figure_id, { fig_id: r.fig_id, muster: [], wissen: [], sichten: [] });
    return out.get(r.figure_id);
  };
  const want = (r) => !only || only.has(r.figure_id);
  for (const r of db.prepare(`
    SELECT i.figure_id, f.fig_id, i.art, i.text, i.zitat, i.page_id, i.bis_page_id,
           p.page_name, b.page_name AS bis_page_name
      FROM figure_inner_facts i
      JOIN figures f ON f.id = i.figure_id
      LEFT JOIN pages p ON p.page_id = i.page_id
      LEFT JOIN pages b ON b.page_id = i.bis_page_id
     WHERE i.book_id = ? AND f.user_email IS ?
     ORDER BY i.figure_id, i.sort_order`).all(bookId, userEmail || null).filter(want)) {
    const e = entry(r);
    const muster = MUSTER_ARTEN.includes(r.art);
    (muster ? e.muster : e.wissen).push({
      art: r.art, text: r.text, zitat: r.zitat, page_id: r.page_id, page_name: r.page_name || null,
      ...(muster ? {} : { bis_page_id: r.bis_page_id, bis_page_name: r.bis_page_name || null }),
    });
  }
  const views = new Map();
  for (const r of db.prepare(`
    SELECT v.id, v.figure_id, f.fig_id, v.other_id, o.fig_id AS other_fig_id, o.name AS other_name, v.naehe, v.sicht
      FROM figure_views v
      JOIN figures f ON f.id = v.figure_id
      JOIN figures o ON o.id = v.other_id
     WHERE v.book_id = ? AND f.user_email IS ?
     ORDER BY v.figure_id, v.id`).all(bookId, userEmail || null).filter(want)) {
    const view = { other_id: r.other_id, other_fig_id: r.other_fig_id, other_name: r.other_name, naehe: r.naehe, sicht: r.sicht, verlauf: [] };
    views.set(r.id, view);
    entry(r).sichten.push(view);
  }
  if (views.size) {
    for (const s of db.prepare(`
      SELECT s.view_id, s.page_id, p.page_name, s.naehe, s.was
        FROM figure_view_steps s
        JOIN figure_views v ON v.id = s.view_id
        LEFT JOIN pages p ON p.page_id = s.page_id
       WHERE v.book_id = ? ORDER BY s.view_id, s.sort_order`).all(bookId)) {
      views.get(s.view_id)?.verlauf.push({ page_id: s.page_id, page_name: s.page_name || null, naehe: s.naehe, was: s.was });
    }
  }
  return out;
}

/** Zusammenführen Quelle → Ziel (in der Transaktion von db/entity-merge.js): wer schon
 *  ein Innenleben hat, behält es, sonst kommt das der Quelle. Sichten anderer auf die
 *  Quelle gelten danach dem Ziel; eine Sicht auf sich selbst entsteht nie. */
function mergeFigureInner(sourceId, targetId) {
  const moved = { innerFacts: 0, views: 0 };
  db.prepare('DELETE FROM figure_views WHERE (figure_id = ? AND other_id = ?) OR (figure_id = ? AND other_id = ?)')
    .run(sourceId, targetId, targetId, sourceId);
  for (const [table, key] of [['figure_inner_facts', 'innerFacts'], ['figure_views', 'views']]) {
    if (db.prepare(`SELECT 1 FROM ${table} WHERE figure_id = ?`).get(targetId)) continue;
    moved[key] += db.prepare(`UPDATE ${table} SET figure_id = ? WHERE figure_id = ?`).run(targetId, sourceId).changes;
  }
  moved.views += db.prepare('UPDATE OR IGNORE figure_views SET other_id = ? WHERE other_id = ?').run(targetId, sourceId).changes;
  return moved;
}

module.exports = { MUSTER_ARTEN, WISSEN_ARTEN, replaceFigureInner, getFigureInnerScan, listFigureInner, mergeFigureInner };
