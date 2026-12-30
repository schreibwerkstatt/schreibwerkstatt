// Antworten eines Übersicht-Loads (load.js#_loadBookOverviewOnce) in den
// Tile-State und den geteilten Katalog schreiben.
import { assignCatalogList } from '../cards/catalog-store.js';

const num = (v) => (v != null ? Number(v) : null);
const list = (v) => (Array.isArray(v) ? v : []);
// Nur was im Text steht: Einträge «nicht mehr im Text» zählen in keiner Kachel
// (gleiche Regel wie die Szenen-Karte, book/szenen-stats.js).
const live = (rows) => rows.filter(r => !r.stale);

// Tile-State je Teil der gebündelten Antwort: Teil-Key → Felder.
const PART_FIELDS = {
  coverage: (d) => ({ overviewCoverage: d || null }),
  heat: (d) => ({ overviewHeat: d || null }),
  review: (d) => ({ overviewLastReview: list(d)[0] || null, overviewPrevReview: list(d)[1] || null }),
  recent: (d) => ({ overviewRecent: list(d) }),
  figuren: (d) => ({ overviewFiguren: live(list(d?.figuren)) }),
  szenen: (d) => ({ overviewSzenen: live(list(d?.szenen)) }),
  orte: (d) => ({ overviewOrte: live(list(d?.orte)) }),
  songs: (d) => ({ overviewSongs: list(d?.songs) }),
  lektorat: (d) => ({ overviewLektoratTime: d || null }),
  // Rückblick-Heatmap-Coverage liefert der Server nur für Tagebücher.
  rueckblick: (d) => ({ overviewRueckblickCoverage: d || null }),
  plot: (d) => ({ overviewPlot: Array.isArray(d?.beats) ? d : null }),
  motifs: (d) => ({ overviewMotifs: Array.isArray(d?.motifs) ? d : null }),
  lexicon: (d) => ({ overviewLexiconData: d && typeof d === 'object' && !Array.isArray(d) ? d : null }),
  ideen: (d) => ({ overviewIdeen: Array.isArray(d?.ideen) ? d.ideen : null }),
  bookChat: (d) => ({ overviewBookChatSessions: Number.isFinite(d?.count) ? d.count : null }),
  submissions: (d) => ({ overviewSubmissions: Number.isFinite(d?.due) ? d : null }),
};

const settingsFields = (s) => ({
  overviewIsFinished: !!s?.is_finished,
  overviewDailyGoalChars: num(s?.daily_goal_chars),
  overviewGoalTargetChars: num(s?.goal_target_chars),
  overviewGoalDeadline: s?.goal_deadline || null,
  overviewBuchtyp: s?.buchtyp || null,
});

const ANALYSIS_LISTS = ['figuren', 'szenen', 'orte'];

/**
 * Tile-State eines Loads zuweisen. Ein ausgefallener Teil behält beim Refresh
 * desselben Buchs seinen letzten Stand (der Hinweis zieht trotzdem); nach einem
 * Buchwechsel wird er geleert, sonst stünden Werte des alten Buchs da.
 * @param {object} ctx  Karte
 * @param {{ bookId, data: object, errored: string[], shared: object|null }} load
 *   `data`: Teil-Key → Daten (inkl. Katalog-Wiederverwendung).
 */
export function applyOverviewData(ctx, { bookId, data, errored, shared }) {
  const sameBook = String(ctx.overviewDataBookId ?? '') === String(bookId);
  for (const [key, fields] of Object.entries(PART_FIELDS)) {
    if (sameBook && errored.includes(key)) continue;
    Object.assign(ctx, fields(data[key]));
  }
  // Rohzahl inkl. stale: ob die Analyse je etwas gefunden hat (overviewNeedsAnalysis).
  const raw = ANALYSIS_LISTS.some(k => list(data[k]?.[k]).length > 0);
  const lost = sameBook && ANALYSIS_LISTS.some(k => errored.includes(k));
  ctx.overviewAnalysisSeen = raw || (lost && !!ctx.overviewAnalysisSeen);
  const failed = shared?.failed || [];
  if (!(sameBook && failed.includes('stats'))) ctx.overviewStats = list(shared?.stats);
  if (!(sameBook && failed.includes('settings'))) Object.assign(ctx, settingsFields(shared?.settings));
  ctx.overviewDataBookId = bookId;
}

const _rawRef = (x) => (Alpine.raw ? Alpine.raw(x) : x);

/** Katalog-Listen, wie sie beim Start des Requests standen (für `applyCatalog`). */
export function catalogRefs() {
  const catalog = (typeof Alpine !== 'undefined' && Alpine.store('catalog')) || {};
  return Object.fromEntries(ANALYSIS_LISTS.map(k => [k, _rawRef(catalog[k])]));
}

/**
 * Frisch geholte Figuren/Schauplätze/Szenen in den geteilten Katalog übernehmen:
 * die Kachel verweist auf dessen Einträge (Name, Sprungziel), und der nächste
 * Load überspringt, was dort liegt. Hat inzwischen jemand anderes die Liste
 * ersetzt (Umbenennen, eigener Loader), bleibt dessen neuerer Stand.
 */
export function applyCatalog(bookId, data, refs) {
  const catalog = Alpine.store('catalog') || {};
  // Geleert (Klick auf den Titel während des Loads) ist kein neuerer Stand.
  const untouched = (key) => _rawRef(catalog[key]) === refs[key] || !catalog[key]?.length;
  if (Array.isArray(data.figuren?.figuren) && untouched('figuren')) {
    window.__app?.applyFigurenList?.(bookId, data.figuren.figuren);
  }
  for (const [key, stamp] of [['orte', 'orteUpdatedAt'], ['szenen', 'szenenUpdatedAt']]) {
    if (!Array.isArray(data[key]?.[key]) || !untouched(key)) continue;
    assignCatalogList(key, bookId, data[key][key]);
    Alpine.store('catalogUi')[stamp] = data[key].updated_at || null;
  }
}
