'use strict';

// Ein Buch-Bundle (buildBookJson-Format, lib/book-bundle.js) in ein Buch
// schreiben — gemeinsamer Schreibpfad fuer Fassungs-Restore (ganzes Buch und
// einzelne Seite/Kapitel, routes/snapshots/restore.js) und .swbook-Import
// (routes/jobs/book-import.js).
//
//   materializeOps(bookId, ops, ctx, opts)  Kapitel + Seiten anlegen/aktualisieren
//   applyBundleSettings(bookId, settings, { allowLektorBookChat, only })
//   remapChapterXrefs(html, idMap)          Kapitel-Querverweise auf neue IDs
//   remapPassageHtml(html, maps)            dasselbe + Quellen + Bild-IDs für HTML neben dem Text (Ablage)
//
// **Restore an Ort und Stelle:** ein Op, dessen `srcId` im Zielbuch noch als
// Seite/Kapitel existiert, aktualisiert genau diese Zeile (savePage/updateChapter)
// statt sie neu anzulegen. Damit bleiben page_id/chapter_id stabil — und mit
// ihnen alles, was per FK daran haengt (Share-Links samt Leser-Kommentaren,
// Ideen, Blog-/HubSpot-Verknuepfungen, Recherche-Links, Seiten-Historie, Szenen-
// Anker). Ausserdem matchen Reader-Diff, Fassungs-Vergleich und Drift-Check
// weiter ueber srcId. Neu angelegt wird nur, was im Ziel fehlt.

const contentStore = require('./content-store');
const logger = require('../logger');
const bookOrder = require('../db/book-order');
const { orderTreeFromOps } = require('./book-bundle');
const { getPageImage, restorePageImages, withoutPageImageRefs } = require('../db/page-images');
const { XREF_HINT } = require('./xref-index');
const { xrefModules, citeHtml } = require('./esm-bridge');
const { sessionEmail } = require('./acl');

// ── Querverweise ─────────────────────────────────────────────────────────────
// `data-xref-id` eines Kapitel-Verweises ist die chapter_id. Wird ein Kapitel
// neu angelegt (andere ID als im Bundle), zeigen Verweise darauf sonst ins
// Leere. idMap: srcChapterId -> neue chapter_id (nur tatsaechlich geaenderte).
async function remapChapterXrefs(html, idMap) {
  if (!html || !idMap || !idMap.size || html.indexOf(XREF_HINT) === -1) return html || '';
  const { XREF_SEL, XREF_ATTR_KIND, XREF_ATTR_ID } = await xrefModules({ withRender: false });
  const { parseHTML } = require('linkedom');
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  const root = document.getElementById('r');
  if (!root) return html;
  let changed = false;
  for (const el of root.querySelectorAll(XREF_SEL)) {
    if (el.getAttribute(XREF_ATTR_KIND) !== 'chapter') continue;
    const next = idMap.get(Number(el.getAttribute(XREF_ATTR_ID)));
    if (next == null) continue;
    el.setAttribute(XREF_ATTR_ID, String(next));
    changed = true;
  }
  return changed ? root.innerHTML : html;
}

// ── Quellenangaben ───────────────────────────────────────────────────────────
// `data-src` einer Quellenangabe (span.cite, Blockzitat) ist die sources.id. Der
// Import legt die Quellen in der Bibliothek des Importierenden an bzw. findet sie
// dort (db/book-migration-data/werk.js#restoreSources) — idMap: alt → neu.
async function remapCitations(html, idMap) {
  if (!html || !idMap || !idMap.size || html.indexOf('data-src') === -1) return html || '';
  const { CITE_SEL, CITED_QUOTE_SEL, CITE_ATTR_SRC } = await citeHtml();
  const { parseHTML } = require('linkedom');
  const { document } = parseHTML(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  const root = document.getElementById('r');
  if (!root) return html;
  let changed = false;
  for (const el of root.querySelectorAll(`${CITE_SEL}, ${CITED_QUOTE_SEL}`)) {
    const next = idMap.get(Number(el.getAttribute(CITE_ATTR_SRC)));
    if (next == null) continue;
    el.setAttribute(CITE_ATTR_SRC, String(next));
    changed = true;
  }
  return changed ? root.innerHTML : html;
}

// ── Passagen ausserhalb des Manuskripts ──────────────────────────────────────
// HTML, das neben den Abschnitten im Bundle reist (Ablage, book_stash), trägt
// dieselben ID-Verweise wie der Text: Kapitel-Querverweise, Quellenangaben und
// Manuskript-Bilder (`/content/page-image/<id>`). Bilder, die im Bundle nicht
// mitkamen, zeigen danach auf keines (ID 0 gibt es nie).
async function remapPassageHtml(html, { chapterIdMap, sourceIdMap, pageImageIdMap } = {}) {
  let out = await remapChapterXrefs(html || '', chapterIdMap);
  out = await remapCitations(out, sourceIdMap);
  return out.replace(/\/content\/page-image\/(\d+)/g, (m, id) => `/content/page-image/${pageImageIdMap?.get(Number(id)) ?? 0}`);
}

// ── Einstellungen ───────────────────────────────────────────────────────────
// Bundle-Settings ueber den aktuellen Stand legen: nur Keys, die das Bundle
// traegt, werden ueberschrieben — aeltere Fassungen/.swbook-Dateien kennen
// spaetere Felder nicht, die bleiben dann wie sie sind. Die ACL-Freigabe
// `allow_lektor_book_chat` kommt nie aus dem Bundle (Aufrufer entscheidet).
// `only` (Key-Liste) beschraenkt zusaetzlich, welche Keys ueberhaupt aus dem
// Bundle kommen duerfen — der Fassungs-Restore laesst damit Arbeits-/Status-
// Felder (fertig, Ziele, Deadline, Stilprofil …) auf dem aktuellen Stand.
function applyBundleSettings(bookId, settings, { allowLektorBookChat = null, only = null } = {}) {
  if (!settings || typeof settings !== 'object') return;
  const bs = require('../db/book-settings');
  const cur = bs.getBookSettings(bookId);
  const allowed = only ? new Set(only) : null;
  const has = (k) => (!allowed || allowed.has(k)) && Object.prototype.hasOwnProperty.call(settings, k);
  const v = (k) => (has(k) ? settings[k] : cur[k]);

  const patch = {};
  for (const k of bs.MAIN_FIELDS) if (has(k)) patch[k] = settings[k];
  // Sprache/Region nie leeren: ein Bundle ohne gueltigen Wert behaelt den Stand.
  if (!patch.language) delete patch.language;
  if (!patch.region) delete patch.region;
  // Fremde Eingabe: Handlungsjahr nur als Ganzzahl im Bereich der Route, Enums
  // nur mit erlaubtem Wert — sonst «keine Angabe».
  const vals = require('./book-settings-values');
  if (has('handlungsjahr')) {
    const j = settings.handlungsjahr;
    patch.handlungsjahr = Number.isInteger(j) && j >= vals.HANDLUNGSJAHR_MIN && j <= vals.HANDLUNGSJAHR_MAX ? j : null;
  }
  if (has('gender_schreibweise') && !vals.VALID_GENDER.includes(patch.gender_schreibweise)) patch.gender_schreibweise = null;
  if (has('ansprache') && !vals.VALID_ANSPRACHE.includes(patch.ansprache)) patch.ansprache = null;
  patch.allow_lektor_book_chat = allowLektorBookChat == null
    ? cur.allow_lektor_book_chat : (allowLektorBookChat ? 1 : 0);
  bs.saveBookSettings(bookId, patch);
  if (has('entities_enabled')) bs.setBookEntitiesEnabled(bookId, settings.entities_enabled ? 1 : 0);
  if (has('textsorte')) bs.setBookTextsorte(bookId, settings.textsorte);
  const CITATION = ['citation_style', 'bibliography_enabled', 'bibliography_title', 'bibliography_scope',
    'bibliography_in_blog', 'citation_notes'];
  if (CITATION.some(has)) {
    bs.setBookCitationSettings(bookId, Object.fromEntries(CITATION.map(k => [k, v(k)])));
  }
  if (has('figure_numbering') || has('table_numbering')) {
    bs.setBookXrefSettings(bookId, { figure_numbering: v('figure_numbering'), table_numbering: v('table_numbering') });
  }
  if (has('research_profile') || has('research_domains')) {
    bs.setBookResearchSettings(bookId, { research_profile: v('research_profile'), research_domains: v('research_domains') });
  }
  if (has('ideen_stages') && Array.isArray(settings.ideen_stages)) {
    bs.setBookIdeenStages(bookId, settings.ideen_stages);
  }
  // Fremde Eingabe: nur ein Objekt mit Vorlage-Key; jeder Leser normalisiert
  // beim Lesen (school-path.js#resolveSchulsystem), eine unbekannte Vorlage
  // gilt dort als «kein Schulsystem».
  if (has('schulsystem')) {
    const sys = settings.schulsystem;
    bs.setBookSchulsystem(bookId, sys && typeof sys === 'object' && typeof sys.vorlage === 'string' ? sys : null);
  }
}

// ── Kapitel + Seiten ────────────────────────────────────────────────────────
// Bild-BLOBs, die das Bundle mitfuehrt, nur dort neu einfuegen, wo die
// referenzierte page_images-Zeile dieser Seite nicht mehr existiert (sonst
// entstuende bei jedem Restore ein Duplikat). Gibt das (ggf. umgeschriebene) HTML.
function _restoreMissingImages(pageId, html, images) {
  if (!Array.isArray(images) || !images.length) return html;
  const missing = images.filter((im) => {
    const row = im?.oldId != null ? getPageImage(im.oldId) : null;
    return !(row && row.page_id === pageId);
  });
  if (!missing.length) return html;
  return restorePageImages(pageId, html, missing) ?? html;
}

// Ein Op auf eine BESTEHENDE Zeile ist gescheitert (savePage/updateChapter warf,
// z. B. Sanitizer, Lock, transienter DB-Fehler). Die Zeile bleibt mit altem Stand
// stehen und behaelt ihren Platz in der Reihenfolge: ohne `kept` loeschte Pass 3
// (replace) sie — aus einem Schreibfehler wuerde Datenverlust. Der Fehler zaehlt
// trotzdem in `failed`, der Aufrufer meldet ihn.
function _keepOnFailure(id, keptSet, placeInOrder) {
  keptSet.add(id);
  placeInOrder();
}

// ops aus planFromNodes. Optionen:
//   replace              true = das Buch hat danach EXAKT den Stand der Ops: was
//                        nicht zugeordnet wurde, wird geloescht (Seiten in den
//                        Papierkorb), die Reihenfolge inkl. Interleaving per
//                        putOrder gesetzt. false = nur zuordnen/anlegen, nichts
//                        loeschen, neue Knoten reiht ensureTree ein.
//   rootParentChapterId  Eltern-Kapitel fuer Top-Level-Ops (Teilbaum-Restore).
//   dropMissingImages    Bildverweise ohne mitgereistes Bild zeigen auf keines
//                        (Import aus einer anderen Instanz).
//   onProgress(done, total)
// Wirft nicht pro Op: Einzelfehler zaehlen in `failed` (Aufrufer meldet sie).
async function materializeOps(bookId, ops, ctx, { replace = false, rootParentChapterId = null, onProgress = null, sourceIdMap = null, dropMissingImages = false } = {}) {
  const result = {
    chapterIdBySrc: new Map(), pageIdBySrc: new Map(), pageImageIdBySrc: new Map(),
    created: { pages: 0, chapters: 0 }, updated: { pages: 0, chapters: 0 },
    deleted: { pages: 0, chapters: 0 }, failed: 0,
  };
  const [curChapters, curPages] = await Promise.all([
    contentStore.listChapters(bookId, ctx), contentStore.listPages(bookId, ctx),
  ]);
  const chapterById = new Map(curChapters.map(c => [c.id, c]));
  const pageById = new Map(curPages.map(p => [p.id, p]));
  const chapterIdByTemp = new Map();
  const pageIdByOp = new Map();
  const xrefMap = new Map();
  const keptChapters = new Set();
  const keptPages = new Set();
  let done = 0;
  const tick = () => { done += 1; if (onProgress) onProgress(done, ops.length); };
  const parentOf = (o) => (o.parentTempId == null
    ? rootParentChapterId
    : (chapterIdByTemp.get(o.parentTempId) ?? rootParentChapterId));

  // Pass 1: Kapitel. Vor den Seiten, damit jeder Querverweis — auch einer auf
  // ein spaeter im Buch stehendes Kapitel — beim Schreiben schon seine Ziel-ID kennt.
  for (const o of ops) {
    if (o.op !== 'chapter') continue;
    const cur = o.srcId != null ? chapterById.get(o.srcId) : null;
    const inPlace = !!cur && !keptChapters.has(cur.id);
    try {
      if (inPlace) {
        const patch = {};
        if ((cur.name || '') !== (o.name || '')) patch.name = o.name || '';
        if (typeof o.excluded === 'boolean' && !!cur.excluded !== o.excluded) patch.excluded = o.excluded;
        if (Object.keys(patch).length) {
          await contentStore.updateChapter(cur.id, patch, ctx);
          result.updated.chapters += 1;
        }
        chapterIdByTemp.set(o.tempId, cur.id);
        keptChapters.add(cur.id);
        result.chapterIdBySrc.set(o.srcId, cur.id);
      } else {
        const ch = await contentStore.createChapter(
          { book_id: bookId, name: o.name || '', parent_chapter_id: parentOf(o) }, ctx);
        if (o.excluded === true) await contentStore.updateChapter(ch.id, { excluded: true }, ctx);
        chapterIdByTemp.set(o.tempId, ch.id);
        keptChapters.add(ch.id);
        result.created.chapters += 1;
        if (o.srcId != null) {
          result.chapterIdBySrc.set(o.srcId, ch.id);
          if (ch.id !== o.srcId) xrefMap.set(o.srcId, ch.id);
        }
      }
    } catch (e) {
      result.failed += 1;
      logger.warn(`Bundle-Apply: Kapitel «${o.name}» fehlgeschlagen (book=${bookId}): ${e.message}`);
      // Bestehende Zeile bleibt (alter Stand) — ein fehlgeschlagenes Update darf
      // in Pass 3 nicht zur Loeschung werden.
      if (inPlace) _keepOnFailure(cur.id, keptChapters, () => {
        chapterIdByTemp.set(o.tempId, cur.id);
        result.chapterIdBySrc.set(o.srcId, cur.id);
      });
    }
    tick();
  }

  // Pass 2: Seiten.
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (o.op !== 'page') continue;
    const cur = o.srcId != null ? pageById.get(o.srcId) : null;
    const inPlace = !!cur && !keptPages.has(cur.id);
    try {
      let html = await remapChapterXrefs(o.html || '', xrefMap);
      html = await remapCitations(html, sourceIdMap);
      if (inPlace) {
        html = _restoreMissingImages(cur.id, html, o.images);
        const full = await contentStore.loadPage(cur.id, ctx);
        const patch = {};
        if ((full?.html || '') !== html) { patch.html = html; patch.source = 'import'; }
        if ((cur.name || '') !== (o.name || '')) patch.name = o.name || '';
        if (Object.keys(patch).length) {
          await contentStore.savePage(cur.id, patch, ctx);
          result.updated.pages += 1;
        }
        pageIdByOp.set(i, cur.id);
        keptPages.add(cur.id);
        result.pageIdBySrc.set(o.srcId, cur.id);
      } else {
        // Fremde Instanz: die alten Bild-IDs gar nicht erst speichern, sonst stünden
        // sie in der Ausgangs-Revision und zeigten dort auf Bilder anderer Bücher.
        const first = dropMissingImages ? withoutPageImageRefs(html) : html;
        const created = await contentStore.createPage(
          { book_id: bookId, chapter_id: parentOf(o), name: o.name || '', html: first }, ctx);
        if (created?.id && (o.images?.length || dropMissingImages)) {
          const rewritten = restorePageImages(created.id, html, o.images, result.pageImageIdBySrc, { dropMissing: dropMissingImages });
          // Verglichen mit dem Gespeicherten: `null` heisst nur «gleich wie html» — so
          // auch, wenn ein Bild in einer frischen Instanz seine alte ID wiederbekam.
          const final = rewritten ?? html;
          if (final !== first) await contentStore.savePage(created.id, { html: final, source: 'import' }, ctx);
        }
        pageIdByOp.set(i, created.id);
        keptPages.add(created.id);
        result.created.pages += 1;
        if (o.srcId != null) result.pageIdBySrc.set(o.srcId, created.id);
      }
    } catch (e) {
      result.failed += 1;
      logger.warn(`Bundle-Apply: Seite «${o.name}» fehlgeschlagen (book=${bookId}): ${e.message}`);
      if (inPlace) _keepOnFailure(cur.id, keptPages, () => {
        pageIdByOp.set(i, cur.id);
        result.pageIdBySrc.set(o.srcId, cur.id);
      });
    }
    tick();
  }

  if (!replace) {
    try { bookOrder.ensureTree(bookId); } catch (e) { logger.warn(`Bundle-Apply ensureTree (book=${bookId}): ${e.message}`); }
    return result;
  }

  // Pass 3 (replace): was der Ziel-Stand nicht kennt, entfernen. Seiten zuerst —
  // pages.chapter_id/chapters.parent_chapter_id sind ON DELETE SET NULL, ein
  // geloeschtes Kapitel nimmt nichts mit. Geloeschte Seiten landen im Papierkorb
  // (es sind nur die seit dem Ziel-Stand hinzugekommenen).
  for (const p of curPages) {
    if (keptPages.has(p.id)) continue;
    try { await contentStore.deletePage(p.id, ctx); result.deleted.pages += 1; }
    catch (e) { result.failed += 1; logger.warn(`Bundle-Apply: Loeschen Seite ${p.id} fehlgeschlagen: ${e.message}`); }
  }
  for (const c of curChapters) {
    if (keptChapters.has(c.id)) continue;
    try { await contentStore.deleteChapter(c.id, ctx); result.deleted.chapters += 1; }
    catch (e) { result.failed += 1; logger.warn(`Bundle-Apply: Loeschen Kapitel ${c.id} fehlgeschlagen: ${e.message}`); }
  }

  // Reihenfolge + Hierarchie exakt nach Ziel-Stand (inkl. Interleaving).
  try {
    bookOrder.putOrder(bookId, orderTreeFromOps(ops, chapterIdByTemp, pageIdByOp), sessionEmail(ctx));
  } catch (e) {
    result.failed += 1;
    logger.warn(`Bundle-Apply putOrder fehlgeschlagen (book=${bookId}): ${e.message}`);
    bookOrder.clearOrder(bookId);
    try { bookOrder.ensureTree(bookId); } catch { /* bookTree heilt beim naechsten Read */ }
  }
  return result;
}

module.exports = { materializeOps, applyBundleSettings, remapChapterXrefs, remapCitations, remapPassageHtml };
