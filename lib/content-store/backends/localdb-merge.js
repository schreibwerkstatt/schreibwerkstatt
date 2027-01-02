'use strict';
// Abschnitte zusammenfuehren: der direkt folgende Abschnitt B (gleiche
// Geschwisterliste im Baum) geht in A auf. Umkehrung von localdb-split.js.
//
// Eine Transaktion um alles: A bekommt A + B als Text (Optimistic-Concurrency-
// Guard auf BEIDEN Seiten), B landet als Papierkorb-Eintrag in page_deletions
// (wiederherstellbar wie jedes Loeschen), alles, was an B haengt und bleiben
// soll, wird auf A umgehaengt (localdb-merge-anchors.js: Modell), dann wird B
// hart geloescht. Revisionen, Such-/Beleg-/Verweis-Index, Figuren-
// Erwaehnungen, Baum-Abgleich und das Buch-Event zieht die Facade nach.

const { db } = require('../../../db/connection');
const bookOrder = require('../../../db/book-order');
const { _cleanHtmlSafe, loadPage } = require('./localdb');
const { _nextStampIso } = require('./localdb-util');
const { insertTrashEntry, imagesJson } = require('./localdb-delete');
const { applyMergeSideEffects } = require('./localdb-merge-anchors');
const { codedError } = require('../../coded-error');


/** Seiten-ID direkt hinter `pageId` in derselben Geschwisterliste des Baums,
 *  oder null (letzter Abschnitt, oder es folgt ein Kapitel). */
function nextSiblingPageId(tree, pageId) {
  const walk = (nodes) => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === 'page' && n.id === pageId) {
        const next = nodes[i + 1];
        return next?.type === 'page' ? next.id : null;
      }
      if (n.type === 'chapter') {
        const hit = walk(n.children || []);
        if (hit !== undefined) return hit;
      }
    }
    return undefined;
  };
  return walk(tree || []) ?? null;
}

const PAGE_COLS = `page_id, book_id, chapter_id, page_name, body_html, updated_at, local_updated_at,
                   last_editor_email, last_editor_device_id`;

function _conflict(row, pageId) {
  const e = codedError('PAGE_CONFLICT', { status: 409, message: `Page ${pageId} updated by another writer` });
  e.serverUpdatedAt = row.updated_at;
  e.serverEditorEmail = row.last_editor_email;
  e.pageId = pageId;
  return e;
}

/**
 * @param {number} pageId  A — bleibt bestehen.
 * @param {{ nextPageId: number, expectedUpdatedAt?: string|null,
 *           nextExpectedUpdatedAt?: string|null, userEmail?: string|null,
 *           deviceId?: string|null }} opts
 * @returns {Promise<{ page: object, merged: { id: number, name: string }, moved: object }>}
 */
async function mergePageWithNext(pageId, { nextPageId, expectedUpdatedAt = null, nextExpectedUpdatedAt = null, userEmail = null, deviceId = null }) {
  let now = null;
  let moved = {};
  let b = null;

  // Bilder von B fuer den Papierkorb vor der Transaktion lesen (BLOBs, wie
  // deletePage) — der Eintrag soll B samt Bildern wiederherstellen koennen.
  const aHtml = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pageId)?.body_html || '';
  const bPre = db.prepare('SELECT book_id, body_html FROM pages WHERE page_id = ?').get(nextPageId);
  const bImages = bPre ? imagesJson(nextPageId, bPre.book_id, bPre.body_html || '') : null;

  // Ebenso der Sanitizer (gibt den Prozess frei): die Transaktion prueft unten,
  // dass beide Texte noch die gelesenen sind. Block-IDs sind 8 Zufallsbytes; ein
  // Duplikat vergibt ensureBlockIds am Chokepoint neu (ab dem zweiten Vorkommen —
  // A behaelt seine).
  const html = await _cleanHtmlSafe(aHtml + (bPre?.body_html || ''));

  db.transaction(() => {
    const sel = db.prepare(`SELECT ${PAGE_COLS} FROM pages WHERE page_id = ?`);
    const a = sel.get(pageId);
    b = sel.get(nextPageId);
    if (!a || !b) throw codedError('NOT_FOUND', { status: 404, message: `Page ${a ? nextPageId : pageId} not found` });
    if (a.book_id !== b.book_id) throw codedError('MERGE_NOT_ADJACENT', { status: 409, message: 'pages in different books' });
    const { tree } = bookOrder.ensureTree(a.book_id);
    if (nextSiblingPageId(tree, pageId) !== nextPageId) {
      throw codedError('MERGE_NOT_ADJACENT', { status: 409, message: `Page ${nextPageId} does not follow ${pageId}` });
    }
    if (expectedUpdatedAt && a.updated_at !== expectedUpdatedAt) throw _conflict(a, pageId);
    if (nextExpectedUpdatedAt && b.updated_at !== nextExpectedUpdatedAt) throw _conflict(b, nextPageId);
    if ((a.body_html || '') !== aHtml) throw _conflict(a, pageId);
    if ((b.body_html || '') !== (bPre?.body_html || '')) throw _conflict(b, nextPageId);
    // Streng hinter dem alten Stempel von A (localdb-util.js#_nextStampIso).
    now = _nextStampIso(a.updated_at, a.local_updated_at);
    // Ein mit einem Blog-Beitrag verknuepfter B hinterliesse einen verwaisten
    // Beitrag (oder der naechste Sync legte ihn falsch an) — erst loesen.
    const linked = db.prepare('SELECT 1 FROM blog_page_links WHERE page_id = ?').get(nextPageId)
      || db.prepare('SELECT 1 FROM hubspot_page_links WHERE page_id = ?').get(nextPageId);
    if (linked) throw codedError('MERGE_BLOG_LINKED', { status: 409, message: `Page ${nextPageId} is linked to a blog post` });

    db.prepare(`
      UPDATE pages SET body_html = ?, preview_text = NULL, last_editor_email = ?, last_editor_device_id = ?,
                       last_save_id = NULL, local_updated_at = ?, updated_at = ?
       WHERE page_id = ?
    `).run(html, userEmail, deviceId, now, now, pageId);

    insertTrashEntry(b, { deletedBy: userEmail, deviceId, imagesJson: bImages });
    moved = applyMergeSideEffects({ a, b, now });
    db.prepare('DELETE FROM pages WHERE page_id = ?').run(nextPageId);
    // Baum ohne B materialisieren (ensureTree gleicht die Menge ab).
    bookOrder.ensureTree(a.book_id);
  })();

  return { page: await loadPage(pageId), merged: { id: b.page_id, name: b.page_name || '' }, moved };
}

module.exports = { mergePageWithNext, nextSiblingPageId };
