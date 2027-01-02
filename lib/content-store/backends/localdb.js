'use strict';
// localdb-Variante der Content-Store-Facade. Liest/Schreibt ausschliesslich lokale SQLite-Tabellen
// (books/chapters/pages).
//
// Domain-Shape (SSoT: _bookRow in localdb-books.js, _chapterRow/_pageRow hier): Felder `id`, `name`, `html`,
// `position`, `chapter_id`, `book_id`, `slug`, `book_slug`, `updated_at`,
// `created_at`.
//
// Sentinel-Werte: page_id=0 fuer Buch-Scope-Sessions wird respektiert; localdb
// vergibt fuer Neu-Items IDs >= 1_000_001 dank Wasserzeichen aus Migration 106.
//
// **ctx**-Argument wird ignoriert; bleibt Teil der Facade-Signatur.

const { db } = require('../../../db/connection');
const { ensureBlockIds } = require('../../html-clean');
const { deletePage } = require('./localdb-delete');
const { applyMoveSideEffects } = require('./localdb-move');
const { claimNoOpSave, carryEditStatus } = require('./localdb-noop');
const { resolveSaveIds, findReplay, publicSaveId } = require('./localdb-save-ids');
const { likeContains } = require('../../../db/like-escape');
const { _nowIso, _nextStampIso, _notFound } = require('./localdb-util');
const { listBooks, loadBook, createBook, updateBook, deleteBook } = require('./localdb-books');
const logger = require('../../../logger');
const { normEmail } = require('../../email-norm.js');
const { cleanPageBody } = require('../../clean-page-body');

// Page-HTML wird vor dem Write sanitisiert UND mit stabilen Block-IDs versehen
// (data-bid, Basis für lib/block-merge.js). Block-IDs nur auf gespeichertem
// Page-Body — nicht in cleanPageHtml, sonst landen sie auch in Export/WP-Sync.
// Fail closed: scheitert der Sanitizer, wird NICHTS geschrieben — Roh-HTML
// truege sonst genau die aktiven Inhalte (`onerror`, `<script>`) in die DB, die
// stripActiveContent entfernen soll. 422 + i18n-Key `error.HTML_SANITIZE_FAILED`.
async function _cleanHtmlSafe(html) {
  try { return await cleanPageBody(html); }
  catch (cause) {
    logger.warn(`Page-HTML-Sanitizer fehlgeschlagen (${String(html || '').length} Zeichen): ${cause?.message}`);
    const e = new Error('error.HTML_SANITIZE_FAILED');
    e.code = 'HTML_SANITIZE_FAILED';
    e.status = 422;
    e.cause = cause;
    throw e;
  }
}

// Nicht-NULL-Fallback fuer den effektiven Page-Timestamp im Sync-Keyset-Cursor.
// Legacy-/Seed-Rows ohne updated_at sortieren damit ans Anfangsende, OHNE dass
// der Antwort-Cursor je NULL werden kann (siehe pagesChangedSince).
const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

function _chapterRow(r) {
  if (!r) return null;
  return {
    id: r.chapter_id,
    book_id: r.book_id,
    name: r.chapter_name || '',
    slug: r.slug || null,
    book_slug: r._book_slug || null,
    position: r.position ?? null,
    parent_chapter_id: r.parent_chapter_id ?? null,
    excluded: !!r.excluded,
    updated_at: r.updated_at || null,
    created_at: r.updated_at || null,
  };
}

function _pageMetaRow(r) {
  if (!r) return null;
  return {
    id: r.page_id,
    book_id: r.book_id,
    chapter_id: r.chapter_id || null,
    name: r.page_name || '',
    slug: r.slug || null,
    book_slug: r._book_slug || null,
    position: r.position ?? null,
    updated_at: r.local_updated_at || r.updated_at || null,
    created_at: r.updated_at || null,
    preview_text: r.preview_text ?? null,
    draft: false,
    template: false,
  };
}

function _pageRow(r) {
  const meta = _pageMetaRow(r);
  if (!meta) return null;
  return {
    ...meta,
    html: r.body_html || '',
    raw_html: null,
    revision_count: null,
    last_editor_email: r.last_editor_email || null,
    // Client-Kennung des Saves, der diesen Body schrieb (Migration 331) — der
    // Client erkennt daran seinen eigenen Save, dessen Antwort verloren ging.
    // Kennung eines Server-Merges gilt nicht als eigene (localdb-save-ids.js).
    last_save_id: publicSaveId(r.last_save_id),
    updated_by_name: r._last_editor_display || r.last_editor_email || null,
    // Push-getriebener „Zuletzt bearbeitet von <Geraet>"-Hint. device_name ist
    // nur fuer eigene Geraete des Anfragers gefuellt (Join-Scope in loadPage),
    // sonst NULL. is_current_device entscheidet das Frontend per getDeviceId().
    last_editor: {
      device_id: r.last_editor_device_id || null,
      device_name: r._last_editor_device_name || null,
      updated_at: meta.updated_at,
    },
  };
}

// ── Chapters ────────────────────────────────────────────────────────────────

const _chaptersByBookStmt = db.prepare(`
  SELECT c.chapter_id, c.book_id, c.chapter_name, c.slug,
         c.position, c.parent_chapter_id, c.excluded, c.updated_at, b.slug AS _book_slug
    FROM chapters c
    LEFT JOIN books b ON b.book_id = c.book_id
   WHERE c.book_id = ?
   ORDER BY COALESCE(c.position, 0), c.chapter_name COLLATE NOCASE
`);

async function listChapters(bookId, _ctx) {
  return _chaptersByBookStmt.all(bookId).map(r => _chapterRow(r));
}

const _loadChapterStmt = db.prepare(`
  SELECT c.chapter_id, c.book_id, c.chapter_name, c.slug,
         c.position, c.parent_chapter_id, c.excluded, c.updated_at, b.slug AS _book_slug
    FROM chapters c
    LEFT JOIN books b ON b.book_id = c.book_id
   WHERE c.chapter_id = ?
`);

async function loadChapter(chapterId, _ctx) {
  const r = _loadChapterStmt.get(chapterId);
  if (!r) throw _notFound('Chapter', chapterId);
  return _chapterRow(r);
}

async function createChapter({ book_id, name, position, parent_chapter_id }, _ctx) {
  const now = _nowIso();
  let pos = Number.isFinite(position) ? position : null;
  if (pos === null) {
    // Position-Scope: bei Sub-Chapter innerhalb des Parents zaehlen, sonst
    // top-level Kapitel des Buches.
    const r = parent_chapter_id
      ? db.prepare(
          'SELECT COALESCE(MAX(position), 0) AS m FROM chapters WHERE book_id = ? AND parent_chapter_id = ?'
        ).get(book_id, parent_chapter_id)
      : db.prepare(
          'SELECT COALESCE(MAX(position), 0) AS m FROM chapters WHERE book_id = ? AND parent_chapter_id IS NULL'
        ).get(book_id);
    pos = (r?.m || 0) + 1;
  }
  const result = db.prepare(`
    INSERT INTO chapters (book_id, chapter_name, position, parent_chapter_id, updated_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    book_id,
    name,
    pos,
    Number.isFinite(parent_chapter_id) ? parent_chapter_id : null,
    now,
    now,
  );
  return loadChapter(result.lastInsertRowid);
}

async function updateChapter(chapterId, body, _ctx) {
  const sets = [];
  const args = [];
  if (typeof body?.name === 'string')        { sets.push('chapter_name = ?'); args.push(body.name); }
  if (Number.isFinite(body?.position)) {
    sets.push('position = ?'); args.push(body.position);
  }
  if (typeof body?.excluded === 'boolean') { sets.push('excluded = ?'); args.push(body.excluded ? 1 : 0); }
  if (!sets.length) {
    const err = new Error('updateChapter called without changes');
    err.code = 'EMPTY_BODY';
    throw err;
  }
  sets.push('updated_at = ?'); args.push(_nowIso());
  args.push(chapterId);
  const result = db.prepare(`UPDATE chapters SET ${sets.join(', ')} WHERE chapter_id = ?`).run(...args);
  if (!result.changes) throw _notFound('Chapter', chapterId);
  return loadChapter(chapterId);
}

async function deleteChapter(chapterId, _ctx) {
  // Kapitel-Ideen werden Buch-Ideen statt mitzufallen (wie deletePage).
  const result = db.transaction(() => {
    db.prepare('UPDATE ideen SET chapter_id = NULL WHERE chapter_id = ?').run(chapterId);
    return db.prepare(`DELETE FROM chapters WHERE chapter_id = ?`).run(chapterId);
  })();
  if (!result.changes) throw _notFound('Chapter', chapterId);
  return { ok: true };
}

// ── Pages ────────────────────────────────────────────────────────────────────

const _pagesByBookStmt = db.prepare(`
  SELECT p.page_id, p.book_id, p.chapter_id, p.page_name, p.slug,
         p.position, p.updated_at, p.local_updated_at,
         p.preview_text,
         b.slug AS _book_slug
    FROM pages p
    LEFT JOIN books b ON b.book_id = p.book_id
   WHERE p.book_id = ?
   ORDER BY COALESCE(p.position, 0), p.page_name COLLATE NOCASE
`);

async function listPages(bookId, _ctx) {
  return _pagesByBookStmt.all(bookId).map(r => _pageMetaRow(r));
}

// Seiten-Detail (einmal vorbereitet). Geraete-Label nur fuer EIGENE Geraete des
// Anfragers (d.user_email = reqEmail) → kein Leak fremder Geraetenamen; ohne
// Session (Export/Sync/Jobs) kein Match. Label stammt aus dem letzten Save.
const _PAGE_DETAIL_SELECT = `
  SELECT p.page_id, p.book_id, p.chapter_id, p.page_name, p.slug,
         p.position, p.updated_at, p.local_updated_at,
         p.body_html, p.last_editor_email,
         p.last_editor_device_id, p.last_save_id,
         b.slug AS _book_slug,
         u.display_name AS _last_editor_display,
         d.label AS _last_editor_device_name
    FROM pages p
    LEFT JOIN books b ON b.book_id = p.book_id
    LEFT JOIN app_users u ON u.email = p.last_editor_email
    LEFT JOIN app_users_devices d
           ON d.device_id = p.last_editor_device_id AND d.user_email = ?`;
const _loadPageStmt = db.prepare(`${_PAGE_DETAIL_SELECT} WHERE p.page_id = ?`);
const _loadPagesBatchStmt = db.prepare(
  `${_PAGE_DETAIL_SELECT} WHERE p.page_id IN (SELECT value FROM json_each(?))`
);

const _reqEmail = (ctx) => ctx?.session?.user?.email || null;

async function loadPage(pageId, ctx) {
  const r = _loadPageStmt.get(_reqEmail(ctx), pageId);
  if (!r) throw _notFound('Page', pageId);
  return _pageRow(r);
}

function _conflictError(pageId, currentUpdatedAt, currentEditorEmail, currentEditorDisplay, currentEditorDevice) {
  const e = new Error(`Page ${pageId} updated by another writer`);
  e.code = 'PAGE_CONFLICT';
  e.status = 409;
  e.serverUpdatedAt = currentUpdatedAt;
  e.serverEditorEmail = currentEditorEmail;
  e.serverEditorDisplay = currentEditorDisplay;
  e.serverEditorDevice = currentEditorDevice || null;
  return e;
}

async function savePage(pageId, body, ctx) {
  const sets = [];
  const args = [];
  const hasHtml = typeof body?.html === 'string';
  // Bereinigten Body EINMAL erzeugen: er ist der Schreibwert und zugleich
  // der Vergleichsmaßstab des No-op-Checks weiter unten.
  const cleanHtml = hasHtml ? await _cleanHtmlSafe(body.html) : null;
  if (hasHtml)                                { sets.push('body_html = ?');     args.push(cleanHtml); }
  if (typeof body?.name === 'string')        { sets.push('page_name = ?');     args.push(body.name); }
  if (Number.isFinite(body?.position)) {
    sets.push('position = ?'); args.push(body.position);
  }
  if (body?.chapter_id !== undefined)        { sets.push('chapter_id = ?');    args.push(body.chapter_id || null); }
  if (!sets.length) {
    const err = new Error('savePage called without changes');
    err.code = 'EMPTY_BODY';
    throw err;
  }
  // No-op-Kandidat nur, wenn der Body das einzige Schreibfeld ist: ein Save
  // mit Body + Name/Position/Kapitel (Blog-Pull, HubSpot, Bundle-Import)
  // muss die übrigen Felder schreiben, auch wenn der Body gleich bleibt.
  const bodyOnly = hasHtml && sets.length === 1;

  // Editor-Email nur bei Body-Change setzen — reine Rename/Reorder bewahren
  // den letzten Body-Autor (sonst springt der Tree-/History-Hinweis bei jedem
  // Drag-Drop um). userEmail kommt aus ctx.session, sonst null.
  const userEmail = ctx?.session?.user?.email || null;
  if (hasHtml) {
    sets.push('last_editor_email = ?'); args.push(userEmail);
    // Geraet, das den Body-Edit schrieb (fuer den geraete-bewussten /changes-Feed).
    // Nur bei Body-Change; Server-/Job-Pfade liefern kein device_id → NULL (zaehlt
    // im Collab-Feed dann als Nicht-eigenes-Browser-Geraet, wird wie heute via
    // E-Mail-Match ausgefiltert). FK-Integritaet sichert der Route-Handler durch
    // vorheriges upsertDevice.
    const deviceId = typeof body?.device_id === 'string' && body.device_id ? body.device_id : null;
    sets.push('last_editor_device_id = ?'); args.push(deviceId);
    // Vorschau-Cache verwerfen: der nächste pages-Cache-Lauf berechnet sie aus
    // dem neuen Body (routes/sync.js#syncPagesCache). Steht nach `bodyOnly`,
    // damit der No-op-Check unberührt bleibt.
    sets.push('preview_text = NULL');
  }

  // Save-Kennung (Migration 331): jeder Write setzt sie neu, ohne Kennung auf
  // NULL — ein fremder oder kennungsloser Write beendet so die Eigen-Erkennung
  // aller früheren Saves. Validiert (UUID, gedeckelte Liste) im Route-Handler.
  const { replayId, storedSaveId, ownSaveIds } = resolveSaveIds(body);
  // Wiederholung eines Saves, der schon gelandet ist (Antwort verloren,
  // Client schickt denselben Save erneut): nichts schreiben, Stand liefern.
  const replay = findReplay(pageId, replayId);
  if (replay) {
    const page = await loadPage(pageId, ctx);
    return replay.merged ? { ...page, save_match: 'replay', merged: true } : { ...page, save_match: 'replay' };
  }

  // No-op-Save: der eingeschickte Body ist mit dem gespeicherten identisch —
  // es gibt nichts zu schreiben (kein Zeitstempel-Sprung, keine Revision,
  // kein Reindex, kein Change-Event). Die Erkennung samt atomarer
  // Bestaetigung liegt in localdb-noop.js.
  if (bodyOnly && claimNoOpSave(pageId, cleanHtml, storedSaveId)) {
    const page = await loadPage(pageId, ctx);
    return { ...page, no_change: true };
  }

  sets.push('last_save_id = ?'); args.push(storedSaveId);

  // Streng monoton, auch bei zwei Writes je Millisekunde oder rückwärts gestellter
  // Uhr: zwei Stände mit demselben Stempel liessen im optimistischen Check unten
  // einen veralteten Write durch. Kein await bis zum UPDATE: in Node atomar.
  const prevStamps = db.prepare('SELECT updated_at, local_updated_at, body_html FROM pages WHERE page_id = ?').get(pageId);
  const now = _nextStampIso(prevStamps?.updated_at, prevStamps?.local_updated_at);
  sets.push('local_updated_at = ?'); args.push(now);
  sets.push('updated_at = ?');       args.push(now);

  // Optimistic-Concurrency-Guard: wenn der Caller einen Snapshot-Zeitstempel
  // mitliefert, MUSS die DB-Row noch genau diesen Stand haben. Sonst hat ein
  // anderer User dazwischen gespeichert → 409, kein Overwrite. Atomar via
  // WHERE im UPDATE, kein TOCTOU-Fenster zwischen Pre-Check und Write.
  // Ausnahme: der aktuelle Stand stammt von einem Save, den derselbe Schreiber
  // vorher geschickt hat (`own_save_ids`, Antwort verloren) — der neue Stand ist
  // dessen Nachfahre, nichts Fremdes wird überschrieben.
  const expectedUpdatedAt = body?.expected_updated_at || null;
  let sql;
  let stampMatched = true;
  if (expectedUpdatedAt && ownSaveIds.length) {
    const cur = db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(pageId);
    stampMatched = !!cur && cur.updated_at === expectedUpdatedAt;
    sql = `UPDATE pages SET ${sets.join(', ')} WHERE page_id = ? AND (updated_at = ? OR last_save_id IN (SELECT value FROM json_each(?)))`;
    args.push(pageId, expectedUpdatedAt, JSON.stringify(ownSaveIds));
  } else if (expectedUpdatedAt) {
    sql = `UPDATE pages SET ${sets.join(', ')} WHERE page_id = ? AND updated_at = ?`;
    args.push(pageId, expectedUpdatedAt);
  } else {
    sql = `UPDATE pages SET ${sets.join(', ')} WHERE page_id = ?`;
    args.push(pageId);
  }
  const result = db.prepare(sql).run(...args);
  if (!result.changes) {
    // Existiert die Page ueberhaupt? Wenn ja und Stamp passte nicht → Conflict.
    // Geraete-Label wie in loadPage nur fuer eigene Geraete joinen — die
    // Konfliktmeldung nennt dann „auf <Geraet> geaendert" statt eines fremden
    // Usernamens, wenn der Kollisions-Save vom eigenen Zweit-Geraet kam.
    const cur = db.prepare(`
      SELECT p.updated_at, p.last_editor_email, u.display_name AS display,
             d.label AS device_label
        FROM pages p
        LEFT JOIN app_users u ON u.email = p.last_editor_email
        LEFT JOIN app_users_devices d ON d.device_id = p.last_editor_device_id
                                     AND d.user_email = ?
       WHERE p.page_id = ?
    `).get(userEmail, pageId);
    if (cur && expectedUpdatedAt) {
      throw _conflictError(pageId, cur.updated_at, cur.last_editor_email, cur.display, cur.device_label);
    }
    throw _notFound('Page', pageId);
  }
  if (!hasHtml || prevStamps?.body_html === cleanHtml) carryEditStatus(pageId, prevStamps?.updated_at, now);
  const saved = await loadPage(pageId);
  return stampMatched ? saved : { ...saved, save_match: 'own' };
}

async function createPage({ book_id, chapter_id, name, html }, _ctx) {
  if (!book_id) {
    const err = new Error('createPage: book_id required');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const now = _nowIso();
  const cleanHtml = await _cleanHtmlSafe(typeof html === 'string' ? html : '<p></p>');
  const r = db.prepare(
    'SELECT COALESCE(MAX(position), 0) AS m FROM pages WHERE book_id = ?'
  ).get(book_id);
  const pos = (r?.m || 0) + 1;
  const result = db.prepare(`
    INSERT INTO pages (book_id, chapter_id, page_name, body_html, position, updated_at, local_updated_at, last_seen_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(book_id, chapter_id || null, name || '', cleanHtml, pos, now, now, now, now);
  return loadPage(result.lastInsertRowid);
}

// Verschiebt eine Seite in ein anderes Buch — Re-Parent unter Beibehaltung der
// stabilen page_id (kein Copy+Delete). Welche seitengebundene Tabelle mitzieht,
// gekappt oder geloescht wird (und wann ein Seiten-Share widerrufen wird),
// steht in ./localdb-move.js. book_order beider Buecher pflegt der Facade-
// Wrapper via ensureTree/reconcile (Tree-Overlay heilt beim Read).
async function movePage(pageId, { targetBookId, targetChapterId = null } = {}, _ctx) {
  const tBook = parseInt(targetBookId, 10);
  if (!Number.isInteger(tBook) || tBook <= 0) {
    const err = new Error('movePage: targetBookId required');
    err.code = 'BAD_REQUEST';
    err.status = 400;
    throw err;
  }
  const pageRow = db.prepare('SELECT page_id, book_id FROM pages WHERE page_id = ?').get(pageId);
  if (!pageRow) throw _notFound('Page', pageId);
  const sBook = pageRow.book_id;
  if (sBook === tBook) {
    const err = new Error('movePage: source and target book identical');
    err.code = 'SAME_BOOK';
    err.status = 400;
    throw err;
  }
  if (!db.prepare('SELECT 1 FROM books WHERE book_id = ?').get(tBook)) {
    const err = new Error(`movePage: target book ${tBook} not found`);
    err.code = 'TARGET_BOOK_NOT_FOUND';
    err.status = 404;
    throw err;
  }
  let tChap = null;
  if (targetChapterId != null && targetChapterId !== '' && targetChapterId !== 0) {
    tChap = parseInt(targetChapterId, 10);
    const chRow = db.prepare('SELECT book_id FROM chapters WHERE chapter_id = ?').get(tChap);
    if (!chRow || chRow.book_id !== tBook) {
      const err = new Error(`movePage: chapter ${tChap} not in target book ${tBook}`);
      err.code = 'CHAPTER_NOT_IN_TARGET';
      err.status = 400;
      throw err;
    }
  }

  const tx = db.transaction(() => {
    const st = db.prepare('SELECT updated_at, local_updated_at FROM pages WHERE page_id = ?').get(pageId);
    const now = _nextStampIso(st?.updated_at, st?.local_updated_at);
    const pr = db.prepare(
      'SELECT COALESCE(MAX(position), 0) AS m FROM pages WHERE book_id = ?'
    ).get(tBook);
    const pos = (pr?.m || 0) + 1;
    db.prepare(`
      UPDATE pages
         SET book_id = ?, chapter_id = ?, position = ?,
             updated_at = ?, local_updated_at = ?, last_seen_at = ?
       WHERE page_id = ?
    `).run(tBook, tChap, pos, now, now, now, pageId);
    carryEditStatus(pageId, st?.updated_at, now);

    return applyMoveSideEffects(pageId, tBook, tChap);
  });
  const { revokedShareLinks } = tx();

  const page = await loadPage(pageId);
  return { ok: true, sourceBookId: sBook, targetBookId: tBook, page, revokedShareLinks };
}

// ── Higher-level helpers ────────────────────────────────────────────────────

async function bookTree(bookId, _ctx) {
  const chapters = await listChapters(bookId);
  const pages = await listPages(bookId);
  const byChapter = new Map(chapters.map(c => [c.id, { ...c, pages: [] }]));
  const topPages = [];
  for (const p of pages) {
    const bucket = p.chapter_id ? byChapter.get(p.chapter_id) : null;
    if (bucket) bucket.pages.push(p);
    else topPages.push(p);
  }
  return { chapters: Array.from(byChapter.values()), topPages };
}

// Inkrementeller Delta-Pull fuer native Offline-Clients (Mac-Focus-Writer).
// Liefert NUR Metadaten (id, updated_at) der seit dem Cursor geaenderten/neuen
// Seiten — vollen Body laedt der Aufrufer per loadPagesBatch nach. Keyset-Cursor
// (updated_at, page_id), damit Seiten mit identischem Timestamp an der Limit-
// Grenze nicht verlorengehen. `cursor` = { since, sinceId } oder null (Voll-Pull).
// effektives updated_at = COALESCE(local_updated_at, updated_at, EPOCH), identisch
// zu dem, was loadPage als `updated_at` exponiert (modulo EPOCH-Fallback). Der
// EPOCH-Fallback ist Pflicht: ohne ihn sortiert eine Legacy-Row mit NULL-Timestamp
// als erste Zeile nach vorne und der Antwort-Cursor `since` (= letzter Wert) bliebe
// NULL → der Client kann den Cursor nie vorruecken (Endlos-Baseline-Replay). Der
// COALESCE-Ausdruck steht deshalb IDENTISCH in SELECT, WHERE und ORDER BY.
function pagesChangedSince(bookId, cursor, limit = 200) {
  const lim = Math.min(Math.max(parseInt(limit, 10) || 200, 1), 500);
  const since = cursor && cursor.since && !Number.isNaN(Date.parse(cursor.since)) ? cursor.since : null;
  const sinceId = cursor && Number.isFinite(Number(cursor.sinceId)) ? parseInt(cursor.sinceId, 10) : 0;
  const rows = db.prepare(`
    SELECT page_id AS id, COALESCE(local_updated_at, updated_at, ?) AS updated_at
      FROM pages
     WHERE book_id = ?
       AND (
         ? IS NULL
         OR COALESCE(local_updated_at, updated_at, ?) > ?
         OR (COALESCE(local_updated_at, updated_at, ?) = ? AND page_id > ?)
       )
     ORDER BY COALESCE(local_updated_at, updated_at, ?) ASC, page_id ASC
     LIMIT ?
  `).all(EPOCH_ISO, bookId, since, EPOCH_ISO, since, EPOCH_ISO, since, sinceId, EPOCH_ISO, lim);
  return rows;
}

/** Seiten-Details in EINER Abfrage, in Meta-Reihenfolge; `ctx` wie bei loadPage.
 *  Fehlende Seite: `onError(meta, err)` → Ersatz oder null (auslassen); sonst throw. */
async function loadPagesBatch(pageMetas, ctx, { onError = null } = {}) {
  const metas = Array.isArray(pageMetas) ? pageMetas : [];
  if (!metas.length) return [];
  const ids = metas.map(m => Number(m.id));
  const byId = new Map(
    _loadPagesBatchStmt.all(_reqEmail(ctx), JSON.stringify(ids)).map(r => [r.page_id, r])
  );
  const out = [];
  for (let i = 0; i < metas.length; i++) {
    const r = byId.get(ids[i]);
    if (r) { out.push(_pageRow(r)); continue; }
    const err = _notFound('Page', metas[i].id);
    if (!onError) throw err;
    const fallback = onError(metas[i], err);
    if (fallback) out.push(fallback);
  }
  return out;
}

// ── Search ──────────────────────────────────────────────────────────────────
// Simple Substring-Suche auf page_name + body_html als Fallback;
// die echte Volltextsuche laeuft ueber FTS5 in lib/search.js.
// ACL via book_id-Param (Caller filtert separat).

async function searchPages(query, { bookId, count = 20 } = {}, _ctx) {
  const q = (query || '').toString().trim();
  if (q.length < 2) return [];
  const safeCount = Math.min(Math.max(parseInt(count, 10) || 20, 1), 100);
  const pattern = likeContains(q);
  const sql = bookId
    ? `SELECT p.page_id, p.book_id, p.chapter_id, p.page_name, p.slug,
              p.position, p.updated_at, p.local_updated_at,
              b.slug AS _book_slug
         FROM pages p
         LEFT JOIN books b ON b.book_id = p.book_id
        WHERE p.book_id = ?
          AND (p.page_name LIKE ? ESCAPE '\\' OR p.body_html LIKE ? ESCAPE '\\')
        LIMIT ?`
    : `SELECT p.page_id, p.book_id, p.chapter_id, p.page_name, p.slug,
              p.position, p.updated_at, p.local_updated_at,
              b.slug AS _book_slug
         FROM pages p
         LEFT JOIN books b ON b.book_id = p.book_id
        WHERE p.page_name LIKE ? ESCAPE '\\' OR p.body_html LIKE ? ESCAPE '\\'
        LIMIT ?`;
  const args = bookId
    ? [bookId, pattern, pattern, safeCount]
    : [pattern, pattern, safeCount];
  return db.prepare(sql).all(...args).map(r => _pageMetaRow(r));
}

// Vergibt fehlende data-bid auf einer bestehenden Seite — rein additiv, OHNE
// updated_at-Bump, Revision oder FTS-Reindex (Text-Inhalt aendert sich nicht,
// nur Block-Attribute). Idempotent: hat die Seite schon data-bid, No-op. Basis
// fuer Verankerung (Share-Anker / Block-Merge) auf Legacy-/Import-Seiten, die nie
// ueber den Editor-Write-Chokepoint liefen. Bewusst nur ensureBlockIds (kein
// cleanPageHtml), damit der Backfill keine sichtbare Content-Normalisierung
// ausloest.
function backfillBlockIds(pageId) {
  const row = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(pageId);
  if (!row || !row.body_html || row.body_html.includes('data-bid')) return { changed: false };
  const next = ensureBlockIds(row.body_html);
  if (next === row.body_html) return { changed: false };
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(next, pageId);
  return { changed: true };
}

/**
 * Entfernt den Personenbezug eines geloeschten Kontos aus dem Seiten-Snapshot.
 *
 * `pages.last_editor_email` ist eine Anzeige-Kopie fuer das „zuletzt bearbeitet
 * von"-Label; die Wahrheit steht in `page_revisions`, deren FK auf app_users bei
 * einem User-Delete von selbst auf NULL faellt. Auf EIGENEN Buechern erledigt
 * die Buchloeschung alles — diese Funktion ist fuer FREMDE Buecher, an denen der
 * User mitgearbeitet hat und die bestehen bleiben.
 *
 * Steht hier und nicht in lib/account-delete.js, weil `pages` ausschliesslich
 * ueber diesen Chokepoint geschrieben wird (Content-Store-Regel). Bewusst ohne
 * updated_at-Bump, Revision und FTS-Reindex: der Text aendert sich nicht.
 * `last_editor_device_id` braucht keine Behandlung — der FK auf
 * app_users_devices faellt beim User-Delete via CASCADE/SET NULL mit.
 */
function anonymizeUser(email) {
  const e = normEmail(email);
  if (!e) return { pages: 0 };
  const r = db.prepare(
    'UPDATE pages SET last_editor_email = NULL WHERE last_editor_email = ? COLLATE NOCASE'
  ).run(e);
  return { pages: r.changes };
}

module.exports = {
  listBooks, loadBook, createBook, updateBook, deleteBook,
  listChapters, loadChapter, createChapter, updateChapter, deleteChapter,
  listPages, loadPage, savePage, createPage, deletePage, movePage,
  bookTree, loadPagesBatch, searchPages, pagesChangedSince,
  backfillBlockIds, anonymizeUser, _cleanHtmlSafe,
};
