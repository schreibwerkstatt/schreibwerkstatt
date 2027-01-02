'use strict';
// Verwaiste Manuskript-Bilder aufraeumen (Nachtlauf, lib/cache-cleanup.js).
//
// Ein Bild in `page_images` lebt, solange sein Abschnitt lebt (CASCADE). Wird
// nur die Abbildung aus dem Text geloescht, bleibt die Zeile liegen — mit Grund:
// Undo, Revisionen, Fassungen und der Papierkorb koennen sie wieder in den Text
// holen. Geloescht wird darum nur, was
//   1. aelter ist als die Schonfrist (GRACE_DAYS) — deckt offene Editor-
//      Sitzungen, Undo-Verlauf, Offline-Entwuerfe auf Geraeten und
//      Zwischenablagen, die der Server nicht sieht, und
//   2. von KEINER Stelle mehr per ID referenziert wird:
//      - pages.body_html            der aktuelle Text (auch eines ANDEREN
//                                   Abschnitts: Kopie vor `images/adopt`)
//      - page_revisions.body_html   Abschnitts-Revisionen
//      - page_deletions.body_html   Papierkorb (traegt die Bytes zusaetzlich
//                                   als base64; die Referenz zaehlt trotzdem)
//      - book_snapshots.content_json Fassungen — die `light`-Fassung bettet
//                                   die Bytes NICHT ein, sie haengt an der ID
//      - book_stash.html            Ablage (abgelegte Passage mit Abbildung)
//      - page_blog_meta.featured_image_id  Beitragsbild (FK)
//
// Neue Stelle, die eine `/content/page-image/<id>`-Referenz speichert ⇒ hier
// in REFERENCE_SOURCES eintragen, sonst raeumt der Nachtlauf ihr Bild weg.
// Lesezugriff auf `pages` hier statt ueber die Content-Store-Facade: reine
// Ableitung ueber alle Buecher, kein Schreiben (Root-CLAUDE.md erlaubt das in
// einem eigenen db/-Modul).

const { db } = require('./connection');
const { runSteps } = require('../lib/yield-loop');

const GRACE_DAYS = 30;
const REF_RE = /\/content\/page-image\/(\d+)/g;
const NEEDLE = '%/content/page-image/%';

const REFERENCE_SOURCES = [
  { table: 'pages', column: 'body_html' },
  { table: 'page_revisions', column: 'body_html' },
  { table: 'page_deletions', column: 'body_html' },
  { table: 'book_snapshots', column: 'content_json' },
  { table: 'book_stash', column: 'html' },
];

function _tableHas(table, column) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  } catch { return false; }
}

/** Alle Bild-IDs, die irgendwo noch referenziert sind. Zeile für Zeile mit
 *  Pausenstellen: die Suche liest jeden gespeicherten Text. `pages` kommt zuletzt
 *  noch einmal dran — wer währenddessen einen alten Stand zurückholt, bringt eine
 *  Referenz in eine schon gelesene Tabelle. */
function* referencedPageImageIdsSteps() {
  const ids = new Set();
  for (const { table, column } of [...REFERENCE_SOURCES, REFERENCE_SOURCES[0]]) {
    if (!_tableHas(table, column)) continue;
    const stmt = db.prepare(`SELECT ${column} FROM ${table} WHERE rowid = ? AND ${column} LIKE ?`).pluck();
    for (const rowid of db.prepare(`SELECT rowid FROM ${table}`).pluck().all()) {
      yield;
      for (const m of String(stmt.get(rowid, NEEDLE) || '').matchAll(REF_RE)) ids.add(Number(m[1]));
    }
  }
  if (_tableHas('page_blog_meta', 'featured_image_id')) {
    for (const r of db.prepare('SELECT featured_image_id AS id FROM page_blog_meta WHERE featured_image_id IS NOT NULL').iterate()) {
      ids.add(Number(r.id));
    }
  }
  return ids;
}

const referencedPageImageIds = () => runSteps(referencedPageImageIdsSteps());

/** Verwaiste Bilder loeschen. `now` (Date) und `graceDays` fuer Tests.
 *  Liefert die Zahl der geloeschten Zeilen. */
function* pruneOrphanPageImagesSteps({ now = new Date(), graceDays = GRACE_DAYS } = {}) {
  const cutoff = new Date(now.getTime() - graceDays * 86400000).toISOString();
  const candidates = db.prepare('SELECT id FROM page_images WHERE created_at < ?').all(cutoff).map((r) => Number(r.id));
  if (!candidates.length) return 0;
  const keep = yield* referencedPageImageIdsSteps();
  const drop = candidates.filter((id) => !keep.has(id));
  if (!drop.length) return 0;
  const del = db.prepare('DELETE FROM page_images WHERE id = ?');
  let removed = 0;
  for (const id of drop) {
    removed += del.run(id).changes;
    yield;
  }
  return removed;
}
const pruneOrphanPageImages = (opts) => runSteps(pruneOrphanPageImagesSteps(opts));

module.exports = { pruneOrphanPageImages, pruneOrphanPageImagesSteps, referencedPageImageIds, GRACE_DAYS, REFERENCE_SOURCES };
