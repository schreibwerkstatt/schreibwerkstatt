'use strict';
// Druckreife-Check: was an einem Buch vor Export oder Einreichung noch offen
// ist. Deterministisch, ohne KI, nur lesend. Doku: docs/druckreife.md.
//
// Geprüft wird der EXPORT-UMFANG: vom Export ausgeschlossene Kapitel (samt
// Nachfahren, lib/chapter-exclusion.js) fallen heraus, genau wie in
// lib/load-contents.js#_loadBookGroups. Ihre Zahl steht in `scope`.
//
// Das Ergebnis hängt vom Betrachter ab: Ideen sind user-privat
// (docs/ideen-board.md), und Share-Kommentare sieht der Buch-Owner über alle
// Links, alle anderen nur über ihre eigenen (docs/share-link.md).
//
// Jeder Punkt: `{ kind, severity, pageId?, chapterId?, snippet?, … }`.
// `severity` ist 'block' (stünde falsch im Buch) oder 'hint' (offen, aber
// druckbar). Beides ist reine Anzeige, kein Export-Gate. Die Kinds sind
// Persistenz-frei, aber Client-Vertrag der Karte (public/js/book/druckreife.js).

const contentStore = require('./content-store');
const { excludedChapterIds } = require('./chapter-exclusion');
const { _groupByChapter } = require('./load-contents');
const { buildXrefContext, applyXrefsInGroups } = require('./xref-render');
const { resolveBidsToPages } = require('./share-helpers');
const { htmlToPlainText } = require('./html-text');
const { citeHtml, todoHtml, esmSync } = require('./esm-bridge');
const { isValidIsbn13 } = require('./publication-meta');
const { isJournalisticBook } = require('./buchtyp');
const { isOpenIdeeStatus } = require('./ideen-status');
const { getBookSettings } = require('../db/book-settings');
const { getMeta } = require('../db/book-publication');
const { listBookStatus, statusChain, userUsesEditStatus } = require('../db/redaktion');
const { listSources } = require('../db/sources');
const { listBoardIdeen } = require('../db/ideen');
const { openReviewItemsForBook } = require('../db/druckreife');
const { bookContact } = require('./book-contact');
const { latestExpose } = require('../db/expose');
const { parseHTML } = require('linkedom');
const crypto = require('crypto');
const { runTask } = require('./worker-task');

const SNIPPET_MAX = 160;

// Ein Abschnitt ohne Text, aber mit einem dieser Blöcke ist eine Bildseite,
// Tabelle oder Diagramm — kein leerer Abschnitt.
const NON_TEXT_BLOCK_RE = /<(img|table|pre|figure|hr)\b/i;

// Publikationsfelder, deren Fehlen ein Hinweis ist. Reihenfolge = Anzeige.
const PUB_FIELDS = ['cover', 'isbn', 'description', 'keywords', 'author_name', 'author_bio'];

// Ziel «Einreichung» (Agentur, Verlag, Wettbewerb): Cover, ISBN und Schlagwörter
// macht der Verlag — ihr Fehlen ist dort Rauschen. Dafür zählt, was Exposé und
// Anschreiben tragen (docs/expose.md, docs/einreichungen.md).
const SUBMISSION_PUB_FIELDS = ['description', 'author_name', 'author_bio', 'zielgruppe', 'vergleichstitel'];

/** Prüfziele: `export` (PDF/EPUB/Word, Default) oder `submission`. */
const DRUCKREIFE_TARGETS = ['export', 'submission'];

// Buchtypen ohne Exposé — die Liste des Prompt-Moduls (gegated in
// tests/unit/expose-prompt.test.mjs), hier nur gelesen.
const _exposeHidden = () => esmSync('public/js/prompts/expose.js').EXPOSE_HIDDEN_BUCHTYPEN;

// ── Cache des Textscans ──────────────────────────────────────────────────────
// Teuer ist nur der Scan des Seiten-HTML (loadPagesBatch + linkedom): Todos,
// Belege, leere Abschnitte, Querverweise. Sein Ergebnis hängt ausschliesslich
// an (a) den Kapiteln (Reihenfolge, Ausschluss, Hierarchie), (b) den
// Abschnitten samt HTML — jede HTML-Änderung rückt `updated_at` vor — und
// (c) den dem Buch zugeordneten Quellen-IDs. Genau das steckt im Schlüssel:
// ein Hash über die vollständigen Zeilen aus listChapters/listPages (erfasst
// auch Löschen, Verschieben, Ausschliessen, das kein `updated_at` des
// Restbuchs berührt) und über die Quellen-IDs. Nicht im Schlüssel und nicht
// im Cache: alles Betrachter- oder Ziel-Abhängige und alle billigen
// DB-Signale (Publikation, Stand, Kommentare, Ideen, Exposé, Kontakt, fertig)
// — die werden je Aufruf frisch gelesen. Darum teilen sich beide Prüfziele
// und alle Betrachter eines Buchs einen Eintrag. Die ACL prüft die Route vor
// dem Aufruf; der Eintrag trägt nur Buchinhalt, den jeder Viewer sieht.
const SCAN_CACHE_MAX = 32;
const _scanCache = new Map(); // bookId → { key, items }

function _scanKey(chapters, pages, linked) {
  return crypto.createHash('sha1')
    .update(JSON.stringify([chapters, pages, [...linked].sort((a, b) => a - b)]))
    .digest('base64');
}

function _scanCacheGet(bookId, key) {
  const hit = _scanCache.get(bookId);
  if (!hit || hit.key !== key) return null;
  // LRU: zuletzt benutzt ans Ende.
  _scanCache.delete(bookId);
  _scanCache.set(bookId, hit);
  return hit.items.map(it => ({ ...it }));
}

function _scanCacheSet(bookId, key, items) {
  _scanCache.delete(bookId);
  _scanCache.set(bookId, { key, items: items.map(it => ({ ...it })) });
  while (_scanCache.size > SCAN_CACHE_MAX) _scanCache.delete(_scanCache.keys().next().value);
}

function _clip(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > SNIPPET_MAX ? t.slice(0, SNIPPET_MAX - 1) + '…' : t;
}

function _root(html) {
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  return document.getElementById('r');
}

// Lesegeordnete Abschnitte im Export-Umfang — dieselbe Ordnung wie der Export.
function _scopePages(chapters, pages, excluded) {
  const order = Object.fromEntries(chapters.map((c, i) => [c.id, i]));
  return pages
    .filter(p => !(p.chapter_id && excluded.has(p.chapter_id)))
    .sort((a, b) => {
      const aO = a.chapter_id ? (order[a.chapter_id] ?? 999) : -1;
      const bO = b.chapter_id ? (order[b.chapter_id] ?? 999) : -1;
      if (aO !== bO) return aO - bO;
      return (a.position ?? 0) - (b.position ?? 0);
    });
}

/** Offene Todo-Kästchen, verwaiste Belege und leere Abschnitte aus dem HTML. */
async function _scanPages(valid, linkedSourceIds, items) {
  const todo = await todoHtml();
  const cite = await citeHtml();
  for (const { p, pd } of valid) {
    if (!pd) continue; // nicht ladbar: keine Aussage, schon gar nicht «leer»
    const html = pd.html || '';
    if (!htmlToPlainText(html).trim() && !NON_TEXT_BLOCK_RE.test(html)) {
      items.push({ kind: 'emptyPage', severity: 'block', pageId: p.id });
      continue;
    }
    const hasTodo = html.indexOf(todo.TODO_ITEM_CLASS) !== -1;
    const hasCite = html.indexOf(cite.CITE_ATTR_SRC) !== -1;
    if (!hasTodo && !hasCite) continue;
    const root = _root(html);
    if (!root) continue;
    if (hasTodo) {
      for (const box of root.querySelectorAll(todo.TODO_BOX_SEL)) {
        if (box.hasAttribute('checked')) continue;
        const text = box.parentNode?.querySelector(todo.TODO_TEXT_SEL)?.textContent || box.parentNode?.textContent || '';
        items.push({ kind: 'todo', severity: 'block', pageId: p.id, snippet: _clip(text) });
      }
    }
    if (hasCite) {
      const { cites, quotes } = cite.collectCiteIndex(root);
      for (const c of cites) {
        if (c.id != null && linkedSourceIds.has(c.id)) continue;
        items.push({ kind: 'cite', severity: 'block', pageId: p.id, snippet: _clip(c.text), sourceId: c.id });
      }
      for (const q of quotes) {
        if (q.id == null || linkedSourceIds.has(q.id)) continue;
        items.push({ kind: 'cite', severity: 'block', pageId: p.id, snippet: _clip(q.el?.textContent), sourceId: q.id });
      }
    }
  }
}

async function _scanXrefs(bookId, groups, userEmail, items) {
  if (!groups.length) return;
  const ctx = await buildXrefContext({ bookId, groups, userEmail });
  // Nur die Verweise zählen; Beschriftungs-Nummern braucht der Check nicht.
  const { unresolved } = await applyXrefsInGroups(groups, { ...ctx, figureNumbering: false, tableNumbering: false });
  for (const u of unresolved) {
    items.push({ kind: 'xref', severity: 'block', pageId: u.pageId ?? null, snippet: _clip(u.text), target: u.kind });
  }
}

/** Textscan des ganzen Buchs, Aufgabe `druckreifeScan` (lib/worker-task/tasks.js):
 *  parst bei einem grossen Buch Millionen Zeichen. `complete: false`, wenn ein
 *  Abschnitt nicht ladbar war — «keine Aussage», kein Stand zum Merken. */
async function scanBookText(bookId, userEmail) {
  const [chapters, pages] = await Promise.all([contentStore.listChapters(bookId), contentStore.listPages(bookId)]);
  const ordered = _scopePages(chapters, pages, excludedChapterIds(chapters));
  const details = ordered.length ? await contentStore.loadPagesBatch(ordered, null, { onError: () => null }) : [];
  const byId = new Map(details.filter(Boolean).map(d => [d.id, d]));
  const loaded = ordered.map(p => ({ p, pd: byId.get(p.id) || null }));
  const linked = new Set(listSources(bookId, { includeArchived: true }).map(s => s.id));
  const items = [];
  await _scanPages(loaded, linked, items);
  await _scanXrefs(bookId, _groupByChapter(loaded.filter(x => x.pd?.html), chapters), userEmail, items);
  return { items, complete: loaded.every(x => x.pd) };
}

// Ohne einen einzigen Stand im Umfang: eine Sammelzeile statt einer je Abschnitt
// — aber nur, solange das Buch nicht fertig ist und der Betrachter den
// Bearbeitungsstand überhaupt kennt (irgendwo gesetzt). Sonst ist sie ein
// Dauerhinweis auf ein Feature, das er nicht nutzt.
function _editStatus(bookId, journalistic, scopePageIds, { userEmail, finished }, items) {
  const statuses = listBookStatus(bookId);
  const chain = statusChain(journalistic);
  const done = chain[chain.length - 1];
  const inScope = scopePageIds.filter(id => statuses[String(id)]);
  if (!inScope.length) {
    if (scopePageIds.length && !finished && userUsesEditStatus(userEmail)) {
      items.push({ kind: 'editStatusUnset', severity: 'hint', count: scopePageIds.length });
    }
    return;
  }
  for (const id of scopePageIds) {
    const st = statuses[String(id)];
    if (!st || st.status !== done) items.push({ kind: 'editStatus', severity: 'hint', pageId: id, status: st?.status || null });
    else if (st.stale) items.push({ kind: 'editStatusStale', severity: 'hint', pageId: id, status: st.status });
  }
}

async function _review(bookId, userEmail, allLinks, inScopePage, items) {
  const rows = openReviewItemsForBook(userEmail, bookId, { allLinks });
  if (!rows.length) return;
  const bids = new Set();
  for (const r of rows) if (r.kind !== 'page' && r.anchor_bid) bids.add(String(r.anchor_bid).toLowerCase());
  const bidToPage = bids.size ? await resolveBidsToPages(bookId, bids) : {};
  for (const r of rows) {
    const pageId = r.kind === 'page' ? r.page_id : (r.anchor_bid ? bidToPage[String(r.anchor_bid).toLowerCase()] ?? null : null);
    if (pageId != null && !inScopePage(pageId)) continue;
    items.push({
      kind: r.suggestion_state === 'open' ? 'suggestion' : 'comment',
      severity: 'hint',
      pageId,
      snippet: _clip(r.anchor_quote || r.body),
      // Nur ein verankertes Zitat steht im Abschnitt (Sprungmarke); der
      // Kommentartext selbst nicht.
      quoted: !!r.anchor_quote,
    });
  }
}

function _ideen(bookId, userEmail, inScopePage, excluded, items) {
  for (const i of listBoardIdeen(bookId, userEmail)) {
    if (!isOpenIdeeStatus(i.status)) continue;
    if (i.page_id != null && !inScopePage(i.page_id)) continue;
    if (i.page_id == null && i.chapter_id != null && excluded.has(i.chapter_id)) continue;
    items.push({
      kind: 'idee', severity: 'hint', ideeId: i.id,
      pageId: i.page_id ?? null, chapterId: i.page_id == null ? (i.chapter_id ?? null) : null,
      snippet: _clip(i.content),
    });
  }
}

function _publication(bookId, items, fields = PUB_FIELDS) {
  const meta = getMeta(bookId);
  const empty = (v) => !String(v ?? '').trim();
  for (const field of fields) {
    if (field === 'cover') { if (!meta.has_cover) items.push({ kind: 'pubMissing', severity: 'hint', field }); continue; }
    if (empty(meta[field])) { items.push({ kind: 'pubMissing', severity: 'hint', field }); continue; }
    if (field === 'isbn') {
      const ok = isValidIsbn13(meta.isbn);
      if (ok === false) items.push({ kind: 'isbnInvalid', severity: 'block', snippet: _clip(meta.isbn) });
      else if (ok === null) items.push({ kind: 'isbnUnchecked', severity: 'hint', snippet: _clip(meta.isbn) });
    }
  }
}

/** Ziel «Einreichung»: Kontaktdaten, die die Unterlagen tragen (die des
 *  Buch-Owners, lib/book-contact.js), und das Exposé des Betrachters — fehlt es
 *  oder ist der Text seither bearbeitet? Verglichen wird gegen `checked_at`:
 *  ein Lauf mit unveränderter Eingabe bestätigt das Exposé für den aktuellen
 *  Text, ohne eine neue Zeile anzulegen (db/expose.js#insertExpose). */
function _submission(bookId, userEmail, isOwner, settings, ordered, items) {
  const contact = esmSync('public/js/shared/author-contact.js');
  // `foreign`: nicht im Profil des Betrachters nachzutragen (Karte ohne Aktion).
  if (!contact.hasContact(bookContact(bookId))) {
    items.push({ kind: 'contactMissing', severity: 'hint', ...(isOwner ? {} : { foreign: true }) });
  }
  if (_exposeHidden().includes(settings.buchtyp)) return;
  const run = latestExpose(bookId, userEmail);
  if (!run) { items.push({ kind: 'exposeMissing', severity: 'hint' }); return; }
  const changed = ordered.filter(p => p.updated_at && p.updated_at > run.checked_at).length;
  if (changed) items.push({ kind: 'exposeStale', severity: 'hint', count: changed, since: run.checked_at });
}

/**
 * @param {number} bookId
 * @param {{ userEmail: string, role: string, ctx: object, target?: 'export'|'submission' }} opts
 *   `ctx`: Request für den Content-Store, `role`: Buch-Rolle des Betrachters.
 *   `target`: Prüfziel, siehe DRUCKREIFE_TARGETS.
 * @returns {Promise<{ items, counts: { block, hint }, scope: { pages, excludedChapters }, journalistic, target }>}
 */
async function computeDruckreife(bookId, { userEmail, role, ctx, target = 'export' }) {
  const submission = target === 'submission';
  const [chapters, pages] = await Promise.all([
    contentStore.listChapters(bookId, ctx),
    contentStore.listPages(bookId, ctx),
  ]);
  const excluded = excludedChapterIds(chapters);
  const ordered = _scopePages(chapters, pages, excluded);
  const scopeIds = new Set(ordered.map(p => p.id));
  const inScopePage = (id) => scopeIds.has(Number(id));

  const settings = getBookSettings(bookId, userEmail) || {};
  const journalistic = isJournalisticBook(settings);
  const linked = new Set(listSources(bookId, { includeArchived: true }).map(s => s.id));

  const scanKey = _scanKey(chapters, pages, linked);
  let items = _scanCacheGet(bookId, scanKey);
  const cached = !!items;
  if (!items) {
    const scan = await runTask('druckreifeScan', [bookId, userEmail]);
    items = scan.items;
    if (scan.complete) _scanCacheSet(bookId, scanKey, items);
  }
  if (!journalistic) _publication(bookId, items, submission ? SUBMISSION_PUB_FIELDS : PUB_FIELDS);
  if (submission) _submission(bookId, userEmail, role === 'owner', settings, ordered, items);
  _editStatus(bookId, journalistic, ordered.map(p => p.id), { userEmail, finished: !!settings.is_finished }, items);
  if (!settings.is_finished) items.push({ kind: 'bookNotFinished', severity: 'hint' });
  await _review(bookId, userEmail, role === 'owner', inScopePage, items);
  _ideen(bookId, userEmail, inScopePage, excluded, items);

  const counts = { block: 0, hint: 0 };
  for (const it of items) counts[it.severity]++;
  const result = { items, counts, scope: { pages: ordered.length, excludedChapters: excluded.size }, journalistic, target: submission ? 'submission' : 'export' };
  // Nur fürs Log der Route, nicht Teil der Antwort.
  Object.defineProperty(result, 'scanCached', { value: cached, enumerable: false });
  return result;
}

module.exports = { computeDruckreife, scanBookText, PUB_FIELDS, SUBMISSION_PUB_FIELDS, DRUCKREIFE_TARGETS, NON_TEXT_BLOCK_RE };
