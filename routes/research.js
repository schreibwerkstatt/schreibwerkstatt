'use strict';
// Recherche-/Wissensboard pro Buch — geteiltes Archiv fuer Notizen, Links,
// Zitate, Faktensplitter und Bilder. Buchweit GETEILT: alle Editoren des Buchs
// sehen dieselben Schnipsel; `user_email` ist reine Ersteller-Attribution, kein
// Sichtbarkeits-Scope (anders als routes/ideen.js). Rein kuratierend/rueckwaerts-
// gewandt — nie generativ im Buchtext.
//
// Jeder Schnipsel ist optional mit beliebig vielen Buch-Entitaeten verknuepfbar
// (Kapitel/Seite/Figur/Ort/Szene/Plot-Beat, Bridge-Tabelle research_item_links)
// und ueber freie Tags (research_item_tags) filterbar.

const express = require('express');
const { db } = require('../db/schema');
const {
  linkTarget, linkedFilterSql, attachRelations, emitItem, replaceUrls, replaceTags, createItem,
  listEntityLinkTargets, urlDuplicateConflict, addItemLink, STATUS_SELECT_SQL, setItemsStatus,
} = require('../db/research-items');
const { toIntId, qMarks } = require('../lib/validate');
const { sessionEmail, requireBook } = require('../lib/acl');
const { scopeMode } = require('../lib/device-scopes');
const { replayIdempotent, rememberIdempotent } = require('../lib/idempotency');
const { bookScope, scopedItem } = require('./research-acl');
const contentStore = require('../lib/content-store');
const { NOW_ISO_SQL } = require('../db/now');
const searchIndex = require('../lib/search');
const {
  RESEARCH_KINDS, LIST_FILTER_KINDS, RESEARCH_STATUS_SET, RESEARCH_OPEN_STATUS_LIST_SQL,
  TITLE_MAX, BODY_MAX, SOURCE_MAX, TAG_MAX, cleanStr,
  textFieldError, flagFieldError, urlsInputError,
  FTS_PREFILTER_LIMIT, CLIENT_LIST_LIMIT, clampListLimit, clampListOffset, toClientItem,
} = require('../lib/research-validate');
const { moveInColumn, setItemRanks } = require('../db/research-order');
const { parseRestoreFields, parseRank } = require('../lib/restore-fields');
const logger = require('../logger');
// Bedeutungs-Index nach Textänderung: entprellt wie beim Abschnitt-Speichern, der
// Delta-Cache bettet nur das geänderte Fundstück neu ein.
const { scheduleAutoIndex } = require('./jobs/embed-index');
const { researchMediaRouter } = require('./research-media');
const { interviewMediaRouter } = require('./interview');
const { researchScrapeRouter } = require('./research-scrape');
const { researchChatProposalsRouter } = require('./research-chat-proposals');
const { researchChatChangesRouter } = require('./research-chat-changes');
const { researchBulkRouter } = require('./research-bulk');

const router = express.Router();
const jsonBody = express.json();

// Medien-Wege (Bild + PDF-Upload, Auslieferung, Löschung) liegen in einem
// eigenen Modul — siehe routes/research-media.js. Mount unter '/' (kein Prefix),
// damit die Pfade /:id/image und /:id/doc aus der bisherigen Route identisch
// bleiben — der Client-Vertrag (docs/clients.md) ändert sich nicht.
router.use('/', researchMediaRouter);
router.use('/', interviewMediaRouter);
// Link-Scrape (POST /:id/scrape) ebenso — eigenes Modul, weil der ausgehende
// Request samt SSRF-Schutz, Timeout und Fehlerabbildung nichts mit dem CRUD des
// Boards zu tun hat. Siehe routes/research-scrape.js.
router.use('/', researchScrapeRouter);
// Speichern eines Recherche-Chat-Vorschlags (POST /chat-proposal): legt das
// Fundstück an UND persistiert den Gespeichert-Status am Vorschlag.
router.use('/', researchChatProposalsRouter);
// Vor PATCH /:id: sonst nähme die Item-Route PATCH /chat-proposal als id.
router.use('/', researchChatChangesRouter);
// Mehrfachauswahl (POST /bulk): eine Aktion auf viele Fundstuecke, eine Transaktion.
router.use('/', researchBulkRouter);

// Item-Modell (Anlegen, Kind-Tabellen, Ausgabeform, linkTarget) liegt in
// db/research-items.js, weil routes/capture.js (Browser-Erweiterung) denselben
// Schreibpfad braucht.

// Erlaubte Sortier-Modi: feste Felder + „link:<dimension>" (nach verknüpfter Entität).
const FIXED_SORTS = {
  updated: 'ri.pinned DESC, ri.updated_at DESC',
  created: 'ri.pinned DESC, ri.created_at DESC',
  title:   "ri.pinned DESC, (ri.title IS NULL OR ri.title = ''), ri.title COLLATE NOCASE, ri.updated_at DESC",
  kind:    'ri.pinned DESC, ri.kind, ri.updated_at DESC',
};

// PATCH-Feld-Deskriptoren für PATCH /:id. Reihenfolge bestimmt die
// Validierungsreihenfolge (kind zuerst). `check` liefert null oder den 400-Body;
// `clean` konvertiert den Eingabewert in den SQL-Wert; `indexed` = das Feld steht
// im Volltext-Index (lib/search.js#_upsertResearch) und verlangt ein Nachziehen.
const PATCH_FIELDS = [
  { name: 'kind',     check: (v) => (RESEARCH_KINDS.has(v) ? null : { error_code: 'INVALID_KIND' }) },
  { name: 'title',    check: (v) => textFieldError('title', v),  clean: (v) => cleanStr(v, TITLE_MAX),  indexed: true },
  { name: 'body',     check: (v) => textFieldError('body', v),   clean: (v) => cleanStr(v, BODY_MAX),   indexed: true },
  { name: 'source',   check: (v) => textFieldError('source', v), clean: (v) => cleanStr(v, SOURCE_MAX), indexed: true },
  { name: 'pinned',   check: (v) => flagFieldError('pinned', v),   clean: (v) => v ? 1 : 0 },
  { name: 'archived', check: (v) => flagFieldError('archived', v), clean: (v) => v ? 1 : 0 },
];

// ── Liste + Filter ─────────────────────────────────────────────────────────
// GET /research?book_id=&kind=&tag=&linked=figure:42&q=&limit=&offset=&view=
//
// Zwei Konsumenten, EIN Lesepfad — die Filter sind fuer beide dieselben, nur die
// Ausgabeform unterscheidet sich:
//   Session (SPA)          volle Item-Form inkl. `body`, ohne LIMIT (das Board
//                          zeigt den ganzen Bestand).
//   Device-Token (Client)  reduzierte Form (lib/research-validate#toClientItem)
//                          und CLIENT_LIST_LIMIT als Default. Der `body` traegt
//                          bis zu 20 000 Zeichen Seitentext, den die Browser-
//                          Erweiterung selbst hochgeladen hat; sie fragt hier
//                          „kenne ich diese Seite schon", nicht nach dem Inhalt.
//   Device-Token + view=board
//                          volle Item-Form wie die SPA (die Android-App zeigt das
//                          ganze Board), Limit wie oben, seitenweise per `offset`.
//                          Nur fuer Token mit `content:write`; ein capture- oder
//                          Nur-Lese-Token bekommt 403 DEVICE_SCOPE_FORBIDDEN — es
//                          ist das Token, das in fremden Browser-Tabs lebt.
//                          Explizit per Parameter statt am Token-Umfang
//                          abgeleitet: ausgelieferte Clients mit content:write-
//                          Token dekodieren die reduzierte Form und behalten sie.
router.get('/', (req, res) => {
  const bookId = bookScope(req, res);
  if (!bookId) return;

  // Geraete-Token → Client-Form. Die ACL darueber ist dieselbe: `editor` auf dem
  // Buch, gleich ob Session oder Token (das Token loest auf den echten User auf).
  const viaToken = req.session?.user?.via === 'device_token';
  const boardView = viaToken && String(req.query.view || '') === 'board';
  if (boardView && scopeMode(req.session.user.scopes) !== 'full') {
    logger.warn(`[research] view=board ohne content:write verweigert (token=${req.session.user.tokenId || '?'})`);
    return res.status(403).json({ error_code: 'DEVICE_SCOPE_FORBIDDEN' });
  }
  const asClient = viaToken && !boardView;
  const limit = clampListLimit(req.query.limit, viaToken ? CLIENT_LIST_LIMIT : null);
  const offset = clampListOffset(req.query.offset);

  const where = ['ri.book_id = ?'];
  const vals = [bookId];

  // LIST_FILTER_KINDS statt RESEARCH_KINDS: 'document'/'image' entstehen nur ueber
  // die Upload-Routen, sind aber filterbare Bestandstypen (wie im Chat-Tool).
  const kind = String(req.query.kind || '').trim();
  if (LIST_FILTER_KINDS.has(kind)) { where.push('ri.kind = ?'); vals.push(kind); }

  if (String(req.query.archived || '') !== '1') where.push('ri.archived = 0');

  const tag = cleanStr(String(req.query.tag || ''), TAG_MAX);
  if (tag) {
    where.push('ri.id IN (SELECT item_id FROM research_item_tags WHERE tag = ?)');
    vals.push(tag);
  }

  // linked=figure:42 → nur Items, die mit dieser Entitaet verknuepft sind.
  const linked = String(req.query.linked || '').trim();
  if (linked) {
    const [lk, lidRaw] = linked.split(':');
    const t = linkTarget(lk);
    const lid = toIntId(lidRaw);
    if (t && lid) {
      const f = linkedFilterSql(lk, lid);
      where.push(`ri.id IN (${f.sql})`);
      vals.push(...f.params);
    }
  }

  // q → FTS5-Vorfilter auf research-Kind dieses Buchs. Gedeckelt auf
  // FTS_PREFILTER_LIMIT Treffer: eine sehr breite Suche in einem sehr grossen
  // Buch sieht die Funde jenseits davon nicht (dokumentiert in docs/clients.md,
  // damit der Client die Grenze spiegeln kann). Scheitert die Suche, antwortet
  // die Route 503 SEARCH_FAILED — die ungefilterte Liste sähe aus wie ein
  // Suchergebnis, das alles trifft.
  const q = String(req.query.q || '').trim();
  if (q) {
    let ids;
    try {
      const hits = searchIndex.query(q, { bookId, kinds: ['research'], limit: FTS_PREFILTER_LIMIT });
      ids = (hits?.hits || []).map(h => h.entity_id).filter(Boolean);
    } catch (e) {
      logger.warn('[research] FTS-Vorfilter fehlgeschlagen: ' + e.message);
      return res.status(503).json({ error_code: 'SEARCH_FAILED' });
    }
    if (!ids.length) return res.json([]);
    where.push(`ri.id IN (${qMarks(ids)})`);
    vals.push(...ids);
  }

  // sort=updated|created|title|kind oder sort=link:<dimension> (nach verknüpfter
  // Entität, in deren Buch-Reihenfolge; Unverknüpfte ans Ende). Angeheftet bleibt
  // immer oben. Der Link-Sort braucht eine korrelierte Subquery, deren Platzhalter
  // VOR den WHERE-Werten gebunden wird → selectVals zuerst.
  const sortRaw = String(req.query.sort || 'updated').trim();
  let selectExtra = '';
  const selectVals = [];
  let orderBy = FIXED_SORTS.updated;
  const linkSort = /^link:(\w+)$/.exec(sortRaw);
  const sortTarget = linkSort ? linkTarget(linkSort[1]) : null;
  if (Object.hasOwn(FIXED_SORTS, sortRaw)) {
    orderBy = FIXED_SORTS[sortRaw];
  } else if (sortTarget) {
    const t = sortTarget;
    selectExtra = `, (SELECT MIN(e.${t.orderCol}) FROM research_item_links l
                        JOIN ${t.table} e ON e.${t.pk} = l.${t.col}
                       WHERE l.item_id = ri.id AND l.target_kind = ?) AS link_rank`;
    selectVals.push(linkSort[1]);
    orderBy = 'ri.pinned DESC, (link_rank IS NULL), link_rank, ri.updated_at DESC';
  }

  // OFFSET verlangt in SQLite ein LIMIT; ohne Limit (SPA) steht -1 = unbegrenzt.
  const pageSql = limit || offset ? `\n      LIMIT ?${offset ? ' OFFSET ?' : ''}` : '';
  const pageVals = limit || offset ? [limit || -1, ...(offset ? [offset] : [])] : [];
  const rows = db.prepare(
    `SELECT ri.id, ri.book_id, ri.user_email, ri.kind, ri.title, ri.body,
            ri.source, ri.image_mime, ri.doc_mime, ri.doc_name, ri.doc_pages, ri.doc_chars,
            ri.status, ri.pinned, ri.archived, ri.sort_order, ri.created_at, ri.updated_at,
            ${STATUS_SELECT_SQL}${selectExtra}
       FROM research_items ri
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}${pageSql}`
  ).all(...selectVals, ...vals, ...pageVals);
  for (const r of rows) delete r.link_rank;
  // attachRelations laeuft auch fuer die Client-Form: sie braucht die `urls`.
  const items = attachRelations(rows);
  res.json(asClient ? items.map(toClientItem) : items);
});

// Tag-Pool des Buchs (mit Häufigkeit) für die Filter-Combobox.
router.get('/tags', (req, res) => {
  const bookId = bookScope(req, res);
  if (!bookId) return;
  const rows = db.prepare(
    `SELECT t.tag AS tag, COUNT(*) AS n
       FROM research_item_tags t JOIN research_items ri ON ri.id = t.item_id
      WHERE ri.book_id = ?
      GROUP BY t.tag ORDER BY n DESC, t.tag ASC`
  ).all(bookId);
  res.json(rows);
});

// Bestand des Buchs ohne jeden Filter: aktive und archivierte Fundstuecke.
// Die Karte unterscheidet damit «das Buch hat noch nichts» von «der Filter
// trifft nichts» und zeigt «n von m» — aus der gefilterten Liste allein ist
// beides nicht ablesbar.
router.get('/count', (req, res) => {
  const bookId = bookScope(req, res);
  if (!bookId) return;
  const r = db.prepare(
    `SELECT COALESCE(SUM(archived = 0), 0) AS active,
            COALESCE(SUM(archived <> 0), 0) AS archived
       FROM research_items WHERE book_id = ?`
  ).get(bookId);
  res.json({ active: r.active, archived: r.archived });
});

// Verknüpfbare Entitäten des Buchs für den Link-Picker (book-shared).
// Kapitel und Seiten kommen über die Content-Store-Facade — sie sind Buchinhalt,
// und den liest keine Route direkt aus `chapters`/`pages`. Die Welt-Entitäten
// (user-skopiert) liefert db/research-items.js.
router.get('/link-targets', async (req, res) => {
  const bookId = bookScope(req, res);
  if (!bookId) return;
  const [chapters, pages] = await Promise.all([
    contentStore.listChapters(bookId, req),
    contentStore.listPages(bookId, req),
  ]);
  res.json({
    chapter: chapters.map(c => ({ id: c.id, label: c.name })),
    page: pages.map(p => ({ id: p.id, label: p.name })),
    ...listEntityLinkTargets(bookId, sessionEmail(req)),
  });
});

// Map page_id → Anzahl verknüpfter, offener (offen/in Arbeit), nicht-archivierter
// Recherche-Items eines Buchs. Speist den Seiten-Indikator (Seitenbaum + Editor) wie /ideen/counts.
// Buchweit geteilt → kein user_email-Filter (anders als Ideen).
router.get('/page-counts', (req, res) => {
  const bookId = bookScope(req, res);
  if (!bookId) return;
  const rows = db.prepare(
    `SELECT l.page_id AS page_id, COUNT(DISTINCT l.item_id) AS n
       FROM research_item_links l
       JOIN research_items ri ON ri.id = l.item_id
      WHERE ri.book_id = ? AND ri.archived = 0
        AND ri.status IN (${RESEARCH_OPEN_STATUS_LIST_SQL})
        AND l.target_kind = 'page' AND l.page_id IS NOT NULL
      GROUP BY l.page_id`
  ).all(bookId);
  const map = {};
  for (const r of rows) map[r.page_id] = r.n;
  res.json(map);
});

// Map chapter_id → Anzahl verknüpfter, offener (offen/in Arbeit), nicht-archivierter
// Recherche-Items eines Buchs. Speist den Kapitel-Indikator im Seitenbaum (analog /page-counts).
// Buchweit geteilt → kein user_email-Filter (anders als Ideen).
router.get('/chapter-counts', (req, res) => {
  const bookId = bookScope(req, res);
  if (!bookId) return;
  const rows = db.prepare(
    `SELECT l.chapter_id AS chapter_id, COUNT(DISTINCT l.item_id) AS n
       FROM research_item_links l
       JOIN research_items ri ON ri.id = l.item_id
      WHERE ri.book_id = ? AND ri.archived = 0
        AND ri.status IN (${RESEARCH_OPEN_STATUS_LIST_SQL})
        AND l.target_kind = 'chapter' AND l.chapter_id IS NOT NULL
      GROUP BY l.chapter_id`
  ).all(bookId);
  const map = {};
  for (const r of rows) map[r.chapter_id] = r.n;
  res.json(map);
});

// ── Anlegen ──────────────────────────────────────────────────────────────
// `book_id` steht hier im BODY (nicht in der Query) und antwortet darum
// `BOOKID_REQ` statt `INVALID_ID` — der Vertrag ist in docs/clients.md fixiert.
// Die 401 kommt aus dem Buch-Guard (`NOT_LOGGED_IN`), es gibt keine zweite
// Login-Pruefung davor.
router.post('/', jsonBody, async (req, res) => {
  const bookId = requireBook(req, res, req.body?.book_id, 'editor', 'BOOKID_REQ');
  if (!bookId) return;
  const userEmail = sessionEmail(req);

  const b = req.body || {};
  // Typfehler und unbrauchbare URLs werden abgewiesen, nicht still verworfen:
  // ein Fundstück ohne die URL, um die es ging, ist schlimmer als ein 400.
  const bad = textFieldError('title', b.title) || textFieldError('body', b.body)
    || textFieldError('source', b.source) || urlsInputError(b.urls);
  if (bad) return res.status(400).json(bad);

  const kind = RESEARCH_KINDS.has(b.kind) ? b.kind : 'note';
  const title = cleanStr(b.title, TITLE_MAX);
  const body = cleanStr(b.body, BODY_MAX);
  const source = cleanStr(b.source, SOURCE_MAX);
  const urls = Array.isArray(b.urls) ? b.urls : [];
  const hasUrl = urls.some(u => cleanStr(typeof u === 'string' ? u : u?.url, Infinity));
  if (!title && !body && !hasUrl) return res.status(400).json({ error_code: 'EMPTY' });

  // Nachgespielt aus einer Offline-Warteschlange (lib/idempotency.js): derselbe
  // Schlüssel liefert das erste Fundstück noch einmal. VOR der Dubletten-Prüfung
  // — sonst bekäme die Wiederholung eines Link-Fundstücks 409 auf sich selbst.
  if (await replayIdempotent(req, res, 'POST /research', userEmail)) return;

  // Dublette: eine der URLs liegt schon an einem (nicht archivierten) Fundstück
  // dieses Buchs → 409 mit der bestehenden Id. Bewusst übersteuerbar
  // (`allow_duplicate: true`): zwei verschiedene Zitate aus derselben Seite sind
  // zwei Fundstücke. Client-Vertrag: docs/clients.md („Recherche-Board").
  if (hasUrl && b.allow_duplicate !== true) {
    const conflict = urlDuplicateConflict(bookId, urls);
    if (conflict) return res.status(409).json(conflict);
  }

  // Undo eines Löschens: Stand aus dem Snapshot (Anlegedatum, Status, Anheften,
  // Archiv, Rang in der Spalte) statt «heute angelegt».
  const parsed = parseRestoreFields(b.restore, { isStatus: (v) => RESEARCH_STATUS_SET.has(v) });
  if (parsed.error_code) return res.status(400).json({ error_code: parsed.error_code });
  let restore = parsed.value;
  if (restore) {
    const r = b.restore;
    const bad = flagFieldError('pinned', r.pinned ?? false) || flagFieldError('archived', r.archived ?? false);
    if (bad) return res.status(400).json(bad);
    const sortOrder = parseRank(r.sort_order);
    if (sortOrder === null) return res.status(400).json({ error_code: 'INVALID_RESTORE' });
    restore = { ...restore, pinned: !!r.pinned, archived: !!r.archived, sortOrder };
  }

  const id = createItem({
    bookId, userEmail, kind, title, body, source, urls, tags: b.tags, restore,
  });
  logger.info(`[research] ${restore ? 'restore' : 'create'} id=${id} kind=${kind}`);
  scheduleAutoIndex(bookId);
  const item = emitItem(id);
  rememberIdempotent(req, 'POST /research', userEmail, item);
  res.json(item);
});

// ── Reihenfolge in einer Status-Spalte ──────────────────────────────────────
// Zwei Formen: `{ moved_id, ids, status? }` = Drop auf dem Board (`ids` = die
// Spalte, wie sie danach zu sehen ist; `status` = Zielspalte), der Server ordnet
// die ausgeblendeten Fundstücke ein. `{ ranks: [{ id, sort_order }] }` = genau
// diese Ränge (Undo/Redo). Geschrieben wird nur in diesem Buch.
router.put('/order', jsonBody, (req, res) => {
  const b = req.body || {};
  const bookId = requireBook(req, res, b.book_id, 'editor', 'BOOKID_REQ');
  if (!bookId) return;

  if (Array.isArray(b.ranks)) {
    const ranks = b.ranks.map(r => ({ id: toIntId(r?.id), sort_order: parseRank(r?.sort_order) }));
    if (!ranks.length || ranks.some(r => !r.id || r.sort_order === null)) return res.status(400).json({ error_code: 'ORDER_REQ' });
    setItemRanks(bookId, ranks);
    return res.json({ ok: true });
  }

  const movedId = toIntId(b.moved_id);
  const ids = Array.isArray(b.ids) ? b.ids.map(toIntId) : [];
  if (!movedId || !ids.includes(movedId) || ids.some(id => !id) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error_code: 'ORDER_REQ' });
  }
  if (b.status !== undefined && !RESEARCH_STATUS_SET.has(b.status)) return res.status(400).json({ error_code: 'INVALID_STATUS' });
  const moved = moveInColumn(bookId, movedId, ids, { status: b.status || null, userEmail: sessionEmail(req) });
  if (!moved) return res.status(400).json({ error_code: 'ORDER_MISMATCH' });
  const item = emitItem(movedId);
  logger.info(`[research] order id=${movedId} status=${item.status} rang=${item.sort_order} geaendert=${moved.after.length}`);
  res.json({ ok: true, item, ...moved });
});

// ── Aktualisieren (Felder + pinned + archived + Tags optional einzeln) ──────
router.patch('/:id', jsonBody, (req, res) => {
  const scope = scopedItem(req, res);
  if (!scope) return;
  const { id } = scope;

  const sets = [];
  const vals = [];
  const b = req.body || {};
  // Alles wird geprüft, BEVOR etwas geschrieben wird — ein ungültiges Feld
  // schreibt auch die gültigen daneben nicht.
  const hasStatus = typeof b.status !== 'undefined';
  if (hasStatus && !RESEARCH_STATUS_SET.has(b.status)) return res.status(400).json({ error_code: 'INVALID_STATUS' });
  // `kind` unverändert mitgeschickt (der Bearbeiten-Dialog sendet ihn immer)
  // ist kein Wechsel: so bleibt ein Bild-/Dokument-/Transkript-Fundstück
  // bearbeitbar, obwohl diese Arten per PATCH nicht gesetzt werden dürfen.
  const currentKind = typeof b.kind === 'undefined' ? null
    : db.prepare('SELECT kind FROM research_items WHERE id = ?').get(id)?.kind;
  let reindex = false;
  for (const f of PATCH_FIELDS) {
    if (typeof b[f.name] === 'undefined') continue;
    if (f.name === 'kind' && b.kind === currentKind) continue;
    const bad = f.check(b[f.name]);
    if (bad) return res.status(400).json(bad);
    sets.push(`${f.name} = ?`);
    vals.push(f.clean ? f.clean(b[f.name]) : b[f.name]);
    if (f.indexed) reindex = true;
  }

  const hasTags = typeof b.tags !== 'undefined';
  const hasUrls = typeof b.urls !== 'undefined';
  if (hasUrls) {
    const bad = urlsInputError(b.urls);
    if (bad) return res.status(400).json(bad);
    reindex = true;
  }
  if (!sets.length && !hasTags && !hasUrls && !hasStatus && typeof b.kind === 'undefined') {
    return res.status(400).json({ error_code: 'NO_FIELDS' });
  }

  // Eine Transaktion wie createItem: Status, Felder, URLs und Tags landen
  // zusammen oder gar nicht.
  db.transaction(() => {
    // Status über den gemeinsamen Schreibweg (hält fest, wer und wann).
    if (hasStatus) setItemsStatus([id], b.status, sessionEmail(req));
    // urls sind Kerninhalt → updated_at auch dann bumpen, wenn nur sie sich ändern.
    if (sets.length || hasUrls) {
      sets.push(`updated_at = ${NOW_ISO_SQL}`);
      db.prepare(`UPDATE research_items SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
    }
    if (hasUrls) replaceUrls(id, b.urls || []);
    if (hasTags) replaceTags(id, b.tags);
  })();
  // Tags, Status, Art und Schalter stehen nicht im Volltext-Index — nur Text-
  // felder und URLs ziehen ihn nach.
  if (reindex) { searchIndex.upsertResearch(id); scheduleAutoIndex(scope.bookId); }
  // Status loggt setItemsStatus; die zwei Schalter daneben hier.
  for (const flag of ['archived', 'pinned']) {
    if (typeof b[flag] !== 'undefined') logger.info(`[research] ${flag}=${b[flag] ? 1 : 0} id=${id}`);
  }
  res.json(emitItem(id));
});

// ── Löschen ────────────────────────────────────────────────────────────────
router.delete('/:id', (req, res) => {
  const scope = scopedItem(req, res);
  if (!scope) return;
  db.prepare('DELETE FROM research_items WHERE id = ?').run(scope.id);
  searchIndex.remove('research', scope.id);
  res.json({ ok: true });
});

// ── Verknüpfung hinzufügen ──────────────────────────────────────────────────
router.post('/:id/links', jsonBody, (req, res) => {
  const scope = scopedItem(req, res);
  if (!scope) return;
  const { id, bookId } = scope;

  const targetKind = String(req.body?.target_kind || '').trim();
  const targetId = toIntId(req.body?.target_id);
  if (!linkTarget(targetKind) || !targetId) return res.status(400).json({ error_code: 'INVALID_TARGET' });
  // Ziel muss zum Buch gehören (Prüfung + idempotenter Insert in db/research-items.js).
  const err = addItemLink(id, bookId, targetKind, targetId);
  if (err) return res.status(400).json({ error_code: err });
  res.json(emitItem(id));
});

// ── Verknüpfung entfernen ────────────────────────────────────────────────────
router.delete('/:id/links/:linkId', (req, res) => {
  const linkId = toIntId(req.params.linkId);
  if (!linkId) return res.status(400).json({ error_code: 'INVALID_ID' });
  const scope = scopedItem(req, res);
  if (!scope) return;
  db.prepare('DELETE FROM research_item_links WHERE id = ? AND item_id = ?').run(linkId, scope.id);
  res.json(emitItem(scope.id));
});

module.exports = router;

