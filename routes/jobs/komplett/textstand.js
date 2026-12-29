'use strict';
// Textstand je Abschnitt: was der Volllauf gelesen hat, und was sich seither geändert hat.
// Grundlage des Delta-Laufs (docs/komplett.md «Textstand je Abschnitt»).
const { loadOrderedBookContents, loadPageContents } = require('../shared/loader');
const { komplettTextOpts } = require('./book-text');
const { skippedChapterIds } = require('./ausfall');
const { textHash, classifyTextState, stampMs } = require('../../../lib/komplett-textstand');
const { loadPageReads, savePageStates, stateBaselineRun } = require('../../../db/komplett-page-state');
const { revisionBaselines, revisionsUpTo } = require('../../../db/komplett-delta');
const { pageTextForAi } = require('../shared/book-text-format');
const { createPacer } = require('../../../lib/yield-loop');

// Kürzere Abschnitte liest keine Analyse: Volllauf, Erkennung und Prognose zählen dieselben.
const MIN_PAGE_CHARS = 30;

/** Hashes der geladenen Abschnitte. Vor `prepareBookText` aufrufen: das bereinigt den
 *  Text in place, die Erkennung vergleicht aber den Text, wie der Loader ihn liefert. */
function snapshotTextState(pageContents) {
  return pageContents.map(p => ({ pageId: p.id, chapterId: p.chapter_id ?? null, hash: textHash(p.text) }));
}

/** Am Ende eines Volllaufs: Stand vorrücken. Ausgenommen sind Abschnitte, deren
 *  Extraktion ausfiel — Multi-Pass kennt die Kapitel, ein gescheiterter Teilpass des
 *  Single-Pass betrifft das ganze Buch. Nicht-fatal: der Katalog ist gespeichert, ohne
 *  Stand liest der nächste Delta-Lauf höchstens zu viel. */
function persistTextState(ctx) {
  const { textState, email, log } = ctx;
  if (!email || !textState?.length) return;
  try {
    const failed = skippedChapterIds(ctx);
    const isUnclean = (s) => ctx.ausfall?.teilweise
      && (!failed.size || s.chapterId == null || failed.has(s.chapterId));
    const clean = textState.filter(s => !isUnclean(s));
    const unclean = textState.filter(isUnclean).map(s => s.pageId);
    savePageStates(email, { clean, unclean });
    log.info(`Textstand gespeichert – ${clean.length} Abschnitte${unclean.length ? `, ${unclean.length} ausgefallene behalten ihren bisherigen Stand` : ''}.`);
  } catch (e) {
    log.warn(`Textstand nicht gespeichert: ${e.message}`);
  }
}

/** Welche Abschnitte haben sich seit der letzten Analyse geändert? Liest denselben
 *  Seitensatz wie der Job. `changedRatio`: Zeichen geänderter Abschnitte am Buch.
 *  `sicher: false`: die Basis ist nur geschätzt (Lauf unbekannten Umfangs).
 *  `gelesen`/`volllaufSeit`: Grundlage für `geleseneFassungen`.
 *  `contents`: schon geladener Seitensatz (gleiche Optionen), spart das zweite Lesen. */
async function detectTextChanges(bookId, userEmail, { contents: loaded = null, onProgress = null, signal = null } = {}) {
  let contents = loaded;
  if (!contents) {
    const { chMap, pages } = await loadOrderedBookContents(bookId);
    contents = await loadPageContents(pages, chMap, MIN_PAGE_CHARS, onProgress, signal, komplettTextOpts(bookId, userEmail));
  }
  const gelesen = loadPageReads(bookId, userEmail);
  const volllauf = stateBaselineRun(bookId, userEmail);
  const base = gelesen.size ? null : volllauf;
  const states = new Map([...gelesen].map(([id, g]) => [id, g.hash]));
  const r = classifyTextState(contents, { states, since: base?.since || null });
  const sum = (list) => list.reduce((s, p) => s + p.text.length, 0);
  const totalChars = sum(contents), changedChars = sum(r.changed);
  return {
    ...r, contents, totalChars, changedChars,
    changedRatio: totalChars ? changedChars / totalChars : 0,
    since: base?.since || null,
    gelesen, volllaufSeit: volllauf?.since || null,
    sicher: r.basis === 'stand' || !!base?.sicher,
  };
}

// Der Stand fällt am Laufende; was der Autor währenddessen speicherte, hat der Lauf nicht
// gelesen. So viele Fassungen davor werden auf die gelesene geprüft.
const FASSUNGEN_MAX = 20;
const TAG_MS = 86400000;

/**
 * Welche Fassung eines Abschnitts steht im Katalog? Eine Basis für alle, die «was kam dazu,
 * was wurde gestrichen» fragen (./indikation.js, ./delta/songs.js). Nicht der letzte Lauf zählt,
 * sondern der letzte, der DIESEN Abschnitt ausgewertet hat: fiel sein Block aus, gilt die
 * Fassung davor.
 * @param changes  detectTextChanges, vor dem ersten gespeicherten Block
 * @returns {Promise<Map>} page_id → { text, genau } | { neu: true } (nie gelesen) |
 *   { unbekannt: true } (gelesen, aber keine Fassung von damals mehr da). `genau: false`:
 *   die Fassung ist älter als die gelesene, der Vergleich enthält eher zu viel.
 */
async function geleseneFassungen(bookId, userEmail, changes, pageIds) {
  const opts = komplettTextOpts(bookId, userEmail);
  const pace = createPacer();
  const heute = new Map(changes.contents.map(p => [p.id, p]));
  const out = new Map();
  for (const id of pageIds) {
    const g = changes.gelesen.get(id);
    if (changes.basis === 'stand' && !g) { out.set(id, { neu: true }); continue; }
    let text = null;
    if (g?.hash) {
      for (const html of revisionsUpTo(id, g.at, FASSUNGEN_MAX)) {
        const t = pageTextForAi(html, opts);
        await pace();
        if (textHash(t) === g.hash) { text = t; break; }
      }
    }
    if (text != null) { out.set(id, { text, genau: true }); continue; }
    // Ohne auffindbaren Stand die jüngste Fassung bis zum Lauf; nie vollständig
    // Ausgewertetes ('') und Bücher ohne Stand messen am letzten Volllauf.
    const bis = g?.hash ? g.at : changes.volllaufSeit;
    // Seither nicht mehr gespeichert: die heutige Fassung ist die von damals.
    const p = heute.get(id);
    if (bis && p && stampMs(p.updated_at) <= stampMs(bis)) { out.set(id, { text: p.text, genau: true }); continue; }
    const rev = bis ? revisionBaselines([id], bis).get(id) : null;
    if (rev?.html != null) out.set(id, { text: pageTextForAi(rev.html, opts), genau: Date.parse(bis) - Date.parse(rev.baseAt) <= TAG_MS });
    else out.set(id, rev?.created && !g?.hash ? { neu: true } : { unbekannt: true });
    await pace();
  }
  return out;
}

module.exports = { MIN_PAGE_CHARS, snapshotTextState, persistTextState, detectTextChanges, geleseneFassungen };
