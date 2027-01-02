'use strict';
// Stil-Index eines Abschnitts: aus welchen Textformen er gerechnet wird und mit
// welchem Buch-Kontext (Eigennamen, Sprache). Eine Stelle für beide Rechenwege:
// den Voll-Sync (routes/sync.js#syncBook — Nachtlauf, «Neu berechnen», Restore,
// Import) und das gezielte Nachrechnen veralteter Abschnitte
// (`reindexStaleStyle`, beim Öffnen der Stil-Karte).
//
// Veraltet heisst: `page_stats.metrics_src` (der `pages.updated_at`, den der
// Stil-Index gemessen hat) weicht vom heutigen Stand ab, die Metrik-Version ist
// alt, oder es gibt noch keine Berechnung. Saves schreiben `words`/`chars`/`tok`
// sofort (Frontend-Batch, Lazy-Pfad), die Stil-Spalten aber nicht — ohne den
// Stempel zeigte die Stil-Karte bis zum Nachtlauf alte Werte.

const { db } = require('../db/connection');
const { CHARS_PER_TOKEN } = require('./ai');
const contentStore = require('./content-store');
const { computePageIndex, writePageIndex, METRICS_VERSION } = require('./page-index');
// Namens-Stoppwörter: ein Baustein mit den Stilmarkierungen.
const { nameStopwords } = require('../public/js/shared/style-analysis.js');
const { pageWordCount, htmlToPlainText, htmlToBlockLines, htmlToPlainTextWithMsgRanges, stripMsgThreads, stripTableBlocks } = require('./html-text');
const { bookLanguage } = require('../db/lexicon');
const { loadBookProperNames } = require('./proper-names');
const { createPacer } = require('./yield-loop');
const { runTask } = require('./worker-task');

// Seiten je Batch-Query.
const PAGE_BATCH = 20;

/** Umfang eines Abschnitts. Nur Seiten-HTML zählt, Namen nicht. Frontend nutzt
 *  dieselbe Formel in public/js/book/tree.js:_syncPageStatsAfterSave. */
function computeStats(html) {
  const text = htmlToPlainText(html || '');
  const words = pageWordCount(html);
  const chars = text.length;
  const tok = Math.round(chars / CHARS_PER_TOKEN);
  return { words, chars, tok };
}

const _upsertPageStats = db.prepare(`
  INSERT INTO page_stats (page_id, book_id, tok, words, chars, updated_at, cached_at)
  VALUES (@page_id, @book_id, @tok, @words, @chars, @updated_at, @cached_at)
  ON CONFLICT(page_id) DO UPDATE SET
    book_id=excluded.book_id,
    tok=excluded.tok, words=excluded.words, chars=excluded.chars,
    updated_at=excluded.updated_at, cached_at=excluded.cached_at
`);

/** Umfangs-Zeile eines Abschnitts schreiben. */
const upsertPageStats = (item) => _upsertPageStats.run(item);

/** Buch-Kontext des Stil-Index: Eigennamen aus Figuren und Schauplätzen
 *  (user-übergreifend, page_stats ist geteilt) fallen aus der Wiederholungs-
 *  Metrik — „Anna" oder „Zürich" sind kein Stil-Befund —, die Buchsprache wählt
 *  Stoppwörter und Sprachprofil. Was ein Name ist und was eine Beschreibung
 *  („Küche der WG"), entscheidet lib/proper-names.js — dieselbe Quelle wie die
 *  Wortschatz-Analyse. */
function styleIndexContext(bookId) {
  return { extraStopwords: nameStopwords(loadBookProperNames(bookId)), language: bookLanguage(bookId) };
}

/** Die Textformen eines Abschnitts. Zwei mit Absicht: `text` ist der Umfang
 *  (Tabellenzellen sind geschriebener Inhalt), `styleText` der Text für die
 *  satzbasierten Metriken ohne Tabellen — dort ist „1.2 Mio" kein Satz
 *  (lib/html-text.js#stripTableBlocks). Nachrichten eines Verlaufs zählen als
 *  Dialog (`msgRanges`), die Dialog-Erkennung liest `lineText` (wie `styleText`, `\n`
 *  an Blockgrenzen), die Satzmetriken laufen ohne Verlauf (`proseText`),
 *  ein Block je Zeile — eine Absatzgrenze beendet einen Satz. */
function pageTextForms(html) {
  const text = htmlToPlainText(html || '');
  const { text: styleText, lineText, msgRanges } = htmlToPlainTextWithMsgRanges(stripTableBlocks(html || ''));
  const proseText = htmlToBlockLines(stripMsgThreads(stripTableBlocks(html || '')));
  return { text, styleText, lineText, msgRanges, proseText };
}

/** Stil-Index eines Abschnitts aus seinen Textformen. */
function computePageStyle(forms, styleCtx) {
  return computePageIndex(forms.styleText, { ...styleCtx, lineText: forms.lineText, msgRanges: forms.msgRanges, proseText: forms.proseText });
}

// Ab dieser Länge rechnet ein Worker: der Stil-Index ist je Abschnitt nicht teilbar,
// und ein Abschnitt mit mehreren Millionen Zeichen braucht rund eine Sekunde.
const LONG_CHARS = 150_000;

/** Umfang, Volltext und Stil-Index eines Abschnitts → { stats, text, index }. */
async function measurePage(html, styleCtx, pace = async () => {}) {
  if (html.length > LONG_CHARS) return runTask('measurePage', [html, styleCtx]);
  const stats = computeStats(html);
  const forms = pageTextForms(html);
  await pace();
  return { stats, text: forms.text, index: computePageStyle(forms, styleCtx) };
}
/** Dasselbe am Stück, für den Worker. */
function measurePageNow(html, styleCtx) {
  const forms = pageTextForms(html);
  return { stats: computeStats(html), text: forms.text, index: computePageStyle(forms, styleCtx) };
}

// Effektiver Stand eines Abschnitts = das `updated_at`, das der Content-Store
// ausliefert (lib/content-store/backends/localdb.js#_pageMetaRow).
const PAGE_STAMP_SQL = 'COALESCE(p.local_updated_at, p.updated_at)';

const _stmtStale = db.prepare(`
  SELECT p.page_id AS id
  FROM pages p
  LEFT JOIN page_stats ps ON ps.page_id = p.page_id
  WHERE p.book_id = ?
    AND (ps.page_id IS NULL
         OR ps.metrics_version IS NULL OR ps.metrics_version < ?
         OR ps.metrics_src IS NOT ${PAGE_STAMP_SQL})
  ORDER BY p.page_id
`);

const _pageExists = db.prepare('SELECT 1 FROM pages WHERE page_id = ?').pluck();

/** IDs der Abschnitte, deren Stil-Werte nicht zum heutigen Text passen. */
function stalePageIds(bookId) {
  return _stmtStale.all(bookId, METRICS_VERSION).map(r => r.id);
}

/** Rechnet den Stil-Index genau der veralteten Abschnitte eines Buchs nach.
 *  Umfang und Stil-Spalten werden zusammen geschrieben, gestempelt mit dem
 *  Stand des geladenen Texts. Buchweite Folgen des Voll-Syncs (Tages-Snapshot,
 *  Figuren-Erwähnungen, Suchindex) bleiben beim Voll-Sync. */
async function reindexStaleStyle(bookId, ctx = null) {
  const ids = stalePageIds(bookId);
  if (!ids.length) return { computed: 0 };
  const styleCtx = styleIndexContext(bookId);
  let computed = 0;
  const pace = createPacer();
  for (let i = 0; i < ids.length; i += PAGE_BATCH) {
    await pace();
    const slice = ids.slice(i, i + PAGE_BATCH).map(id => ({ id }));
    const loaded = await contentStore.loadPagesBatch(slice, ctx, { onError: () => null });
    const now = new Date().toISOString();
    const items = [];
    for (const pd of loaded) {
      if (!pd) continue;
      await pace();
      const { stats, index } = await measurePage(pd.html || '', styleCtx, pace);
      items.push({
        stats: { page_id: pd.id, book_id: bookId, ...stats, updated_at: pd.updated_at || null, cached_at: now },
        index,
        stamp: { at: now, src: pd.updated_at || null },
      });
    }
    db.transaction(() => {
      for (const it of items) {
        if (!_pageExists.get(it.stats.page_id)) continue; // im Fenster gelöscht
        _upsertPageStats.run(it.stats);
        writePageIndex(it.stats.page_id, it.index, it.stamp);
      }
    })();
    computed += items.length;
  }
  return { computed };
}

module.exports = {
  PAGE_BATCH,
  computeStats,
  upsertPageStats,
  styleIndexContext,
  pageTextForms,
  computePageStyle,
  measurePage,
  measurePageNow,
  stalePageIds,
  reindexStaleStyle,
};
