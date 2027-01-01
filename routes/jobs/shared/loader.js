'use strict';
const { getContextConfigFor, providerClass } = require('../../../lib/ai');
const contentStore = require('../../../lib/content-store');
const { i18nError } = require('./jobs');
const { pageTextForAi, formatBook } = require('./book-text-format');
const { pagePreviewTexts } = require('../../../db/content-names');
const { UNGROUPED_CHAPTER_NAME } = require('../../../lib/ungrouped-chapter');
const { createPacer } = require('../../../lib/yield-loop');
const { splitGroupsIntoChunks, halveChunkPages, pageSigSuffix } = require('./chunking');

// Multi-Pass-Grenzen skalieren mit dem Input-Budget (context_window − max_tokens_out)
// des gefragten Providers — nur über `chunkLimitsFor(provider)`:
// singlePass: 70% des Budgets für Buchtext, 30% für System-Prompt + Schema. Bis hier
//   geht ein Buch am Stück durch; darüber entscheidet je Job `fitsSinglePass`.
// perChunk:   Max-Grösse eines einzelnen Chunks. Kleinere lokale Modelle
//   (Mistral Small u.ä.) verlieren bei grossen Inputs Extraktionsqualität;
//   Obergrenze 200K Zeichen kappt absurde Werte bei grossen Kontextfenstern.
// Untergrenzen (20K/10K Zeichen) verhindern zu kleine Pässe bei Misconfig.
// SINGLE_PASS_CHAR_CEILING: Obergrenze hoch genug, dass Claudes 1M-Kontextfenster
//   voll für Single-Pass genutzt wird – dann fährt selbst ein dicker
//   Gesellschaftsroman in einem Pass (voller auflösender Kontext, keine
//   Fakten-basierten False-Positives). Bei 200K-Kontext greift die 0.70-Formel
//   ohnehin lange vorher. Schützt nur gegen absurde Misconfig.
const SINGLE_PASS_CHAR_CEILING = 2000000;
const BATCH_SIZE = 15;

// `maxTokensOut`: das Output-Cap, gegen das gerechnet wird. Ohne Angabe das provider-weite
// `ai.<p>.max_tokens_out` (= cfg.inputBudgetChars, bisheriges Verhalten). Ein Job, der seine
// Calls TIEFER deckelt, MUSS sein eigenes Cap einsetzen — sonst chunkt er gegen ein
// Input-Budget, das seine Calls nie reservieren, und zerlegt das Buch feiner als nötig.
// Konkret die Komplettanalyse: sie deckelt jeden Call auf `ai.<provider>.komplett.extract_max_tokens`
// (phases/tokens.js#komplettMaxTokens), und genau dieser Wert landet als `maxTokensOut` im
// Preflight (routes/jobs/shared/ai.js#aiCall) — Chunk-Grenze und Preflight müssen dieselbe
// Rechnung machen. Für die Cloud-Klasse sind beide Werte identisch (komplettMaxTokens
// liefert dort das Provider-Ceiling) → dort keine Verhaltensänderung.
function chunkLimitsFor(provider, { maxTokensOut } = {}) {
  const cfg = getContextConfigFor(provider);
  const out = Number(maxTokensOut) > 0 ? Number(maxTokensOut) : cfg.maxTokensOut;
  // Floor identisch zu getContextConfigFor: ein inkonsistentes Cap darf das Budget nicht
  // negativ werden lassen.
  const budget = Math.max(2000, cfg.contextWindow - out - cfg.safetyMargin) * cfg.charsPerToken;
  // inputBudget: das volle Prompt-Budget in Zeichen (System + User). singlePass
  // misst nur den Buchtext — wer zusätzlich grosse Kontext-Blöcke einbettet, prüft
  // den fertigen Prompt gegen inputBudget, statt erst im Preflight zu scheitern.
  return {
    inputBudget: Math.floor(budget),
    singlePass: Math.max(20000, Math.min(SINGLE_PASS_CHAR_CEILING, Math.floor(budget * 0.70))),
    perChunk:   Math.max(10000, Math.min(200000, Math.floor(budget * 0.35))),
  };
}

// Liest ein Job das Buch am Stück? Für Jobs, die den Text im Zusammenhang BEURTEILEN
// (Kontinuität, Erzählprofil, Beziehungen über Kapitel hinweg, Bewertungen, Exposé):
// ihnen fehlt im Multi-Pass der Text selbst, sie urteilen dort über Verdichtungen.
// `promptChars` = fertiger Prompt (User + System, inkl. Buchtext), dieselbe Rechnung wie
// der Preflight in aiCall. Er muss immer ins Budget passen. Über der 70-%-Schwelle reicht
// das nur der Cloud-Klasse: lokale Modelle verlieren bei fast vollem Fenster an Qualität.
// Jobs, die Einzelfunde sammeln (Motiv-Vorschläge, Quellen-Erkennung), bleiben bei
// `singlePass`: Stücke finden dort nicht weniger.
function fitsSinglePass(provider, { singlePass, inputBudget }, { textChars, promptChars }) {
  if (textChars <= singlePass) return !(promptChars > inputBudget);
  return providerClass(provider) === 'cloud' && promptChars <= inputBudget;
}

// EXTRAKTIONS-Single-Pass-Schwelle, ENTKOPPELT von der Kontinuitäts-Schwelle
// (singlePassLimit). Ein grosses Kontextfenster (Opus 4.8 + 1M) lässt fast jedes Buch
// Single-Pass laufen — für die KONTINUITÄTSPRÜFUNG erwünscht (Cross-Chapter-Kontext im
// 1M-Fenster), für die EXTRAKTION aber recall-schädlich (ein Call soll ALLE Entitäten aus
// 700K+ Tokens aufzählen; kapitelweise Chunks + Gap-Pässe + Alias-Cluster erwischen den
// Long-Tail zuverlässiger). `extractCapChars` (ai.komplett.extract_single_pass_cap) kappt die
// Extraktion tiefer: 0 = keine Entkopplung (folgt singlePassLimit). Nie unter den
// 20000-Zeichen-Floor. Pure, testbar. */
function resolveExtractSinglePassLimit(singlePassLimit, extractCapChars) {
  const cap = Math.max(0, Number(extractCapChars) || 0);
  if (cap <= 0) return singlePassLimit;
  return Math.max(20000, Math.min(cap, singlePassLimit));
}

// Lädt Buch-Tree (book_order-Overlay angewandt) und liefert chMap mit
// hierarchischem, buchweit eindeutigem Pfad ("Teil 1 › Kapitel 1"), chNameToId-
// Lookup (raw chapter_name, sofern eindeutig, und Pfad → id) und pages[] in echter Buchorganizer-
// Reihenfolge (depth-first). Ersetzt parallele listChapters+listPages-Pfade,
// die bucket-lokale pages.position interpretieren (Cross-Chapter-Order kaputt)
// und Sub-Kapitel als Geschwister flachen.
async function loadOrderedBookContents(bookId, { includeExcluded = false } = {}) {
  const tree = await contentStore.bookTree(bookId);
  const chMap = {};        // id → "Vorfahre › … › Kapitel"
  const chNameToId = {};   // raw chapter_name UND voller Pfad → id (AI-Output toleranter Lookup)
  const chaptersFlat = []; // [{ id, name, parent_id, path }] depth-first
  const pages = [];
  const pathCount = new Map();
  // Ein Name, den zwei Kapitel tragen, löst nicht auf (write-helpers.js#chapterNameMap):
  // der Pfad bleibt eindeutig, der rohe Name fällt aus der Map.
  const ambiguous = new Set();
  const addName = (name, id) => {
    if (ambiguous.has(name)) return;
    if (Object.prototype.hasOwnProperty.call(chNameToId, name) && chNameToId[name] !== id) {
      delete chNameToId[name];
      ambiguous.add(name);
      return;
    }
    chNameToId[name] = id;
  };
  function walk(chapters, prefix, parentId) {
    for (const c of chapters) {
      // Ausgeschlossene Kapitel (chapters.excluded) komplett ueberspringen — inkl.
      // ihrer Unterkapitel (kein rekursiver walk). Betrifft Buchbewertung +
      // Komplettanalyse + Kontinuitaetscheck. Fassungen/Snapshots laufen nicht
      // ueber diesen Loader und behalten ausgeschlossene Kapitel.
      // Ausnahme: includeExcluded=true (Kapitel-Review) laedt den vollen Baum,
      // sodass ein direkt bewertetes Kapitel auch dann bewertbar ist, wenn es
      // (oder ein Vorfahre) ausgeschlossen ist — der Aufrufer filtert danach
      // auf die explizit angeforderten chapter_ids.
      if (c.excluded && !includeExcluded) continue;
      // Gleichnamige Geschwister (zwei «Einleitung» unter demselben Teil) bekämen
      // denselben Pfad — die KI könnte sie im Prompt nicht unterscheiden, die
      // Rückauflösung ihrer Antwort nicht zuordnen. Ab dem zweiten Vorkommen
      // trägt der Pfad darum eine Ordnungszahl: «Einleitung (2)».
      const basePath = prefix ? `${prefix} › ${c.name}` : c.name;
      const seen = (pathCount.get(basePath) || 0) + 1;
      pathCount.set(basePath, seen);
      const path = seen > 1 ? `${basePath} (${seen})` : basePath;
      chMap[c.id] = path;
      addName(c.name, c.id);
      addName(path, c.id);
      chaptersFlat.push({ id: c.id, name: c.name, parent_id: parentId, path });
      for (const p of (c.pages || [])) pages.push({ ...p, chapter_id: c.id });
      walk(c.subchapters || [], path, c.id);
    }
  }
  // Lesereihenfolge wie Seitenleiste und Export: Abschnitte ohne Kapitel
  // (Vorwort, Prolog) stehen am Buchanfang (kanonischer Tree, db/book-order.js).
  for (const p of (tree.topPages || [])) pages.push({ ...p, chapter_id: null });
  walk(tree.chapters || [], '', null);
  return { chMap, chNameToId, chaptersFlat, pages };
}

// Namens→ID-Maps fuer Schreibpfade, die KI-/Katalog-Namen auf Kapitel/Seiten
// aufloesen (db/figures/refs.js#resolveErstePageId/#enrichBelegWithIds). Pure aus
// dem Ergebnis von loadOrderedBookContents. Kapitel-scoped Page-Lookup gegen
// Namenskollisionen: derselbe Seitenname kann in mehreren Kapiteln existieren;
// Key 0 = Seiten ohne Kapitel. `validPageIds`/`validChapterIds` erlauben dem
// Katalog-PUT, mitgebrachte IDs zu behalten, wenn sie zu diesem Buch gehoeren.
function idMapsFromContents({ chNameToId, pages }) {
  const pageNameToIdByChapter = {};
  for (const p of pages) {
    const k = p.chapter_id ?? 0;
    (pageNameToIdByChapter[k] ??= {})[p.name] = p.id;
  }
  return {
    chNameToId,
    pageNameToIdByChapter,
    validPageIds: new Set(pages.map(p => p.id)),
    validChapterIds: new Set(Object.values(chNameToId)),
  };
}

// `textOpts` geht an ./book-text-format.js#pageTextForAi (Text mit Absätzen) — `{ msgRows, langCode }` setzt nur die
// Komplettanalyse (komplett/book-text.js#komplettTextOpts, auch im Delta-Vergleich).
// `keepHtml: true` reicht zusaetzlich das Seiten-HTML durch (Alters-Analyse: sie
// liest Nachrichtenverlaeufe zeilenweise aus dem Markup, figur-alter.js).
async function loadPageContents(pages, chMap, minLength, onBatch, signal = null, { keepHtml = false, ...textOpts } = {}) {
  // Vor-Filter via preview_text aus dem pages-Cache: wenn ein gespeicherter
  // Preview kürzer als minLength ist, ist auch der Volltext zu kurz und wir
  // sparen das Volltext-Laden (oft 100+ leere Stub-Pages pro Buch).
  // Nur sinnvoll wenn minLength <= PREVIEW_CHARS (800) — sonst ist der Preview
  // kein zuverlässiger Indikator.
  let skipped = 0;
  let filteredPages = pages;
  if (minLength > 0 && minLength <= 800 && pages.length > 0) {
    try {
      const previewMap = pagePreviewTexts(pages.map(p => p.id));
      filteredPages = pages.filter(p => {
        const prev = previewMap.get(p.id);
        // Nur skippen wenn Preview existiert UND nachweislich zu kurz.
        // Fehlender Preview = nicht entscheidbar → fetchen.
        if (prev != null && prev.length > 0 && prev.length < minLength) {
          skipped++;
          return false;
        }
        return true;
      });
    } catch (e) {
      filteredPages = pages;
    }
  }
  const loaded = await contentStore.loadPagesBatch(filteredPages, null, {
    batchSize: BATCH_SIZE,
    onBatch,
    signal,
    onError: (_p, e) => {
      if (e.status) throw i18nError('job.error.contentStore', { status: e.status, text: e.bodyText });
      throw e;
    },
  });
  // EINE Abfrage (einheitlicher Stand des Buchs), die Umwandlung in Scheiben:
  // am Stück hielte ein Buch mit tausenden Abschnitten alle anderen User an.
  const pace = createPacer();
  const out = [];
  for (const pd of loaded) {
    await pace();
    const text = pageTextForAi(pd.html, textOpts);
    if (text.length < minLength) continue;
    out.push({
      id: pd.id,
      updated_at: pd.updated_at || '',
      title: pd.name,
      chapter_id: pd.chapter_id || null,
      chapter: pd.chapter_id ? (chMap[pd.chapter_id] || 'Kapitel') : null,
      text,
      ...(keepHtml ? { html: pd.html || '' } : {}),
    });
  }
  return out;
}

function groupByChapter(pageContents) {
  const groupOrder = [], groups = new Map();
  for (const p of pageContents) {
    const key = p.chapter_id != null ? String(p.chapter_id) : '__ungrouped__';
    if (!groups.has(key)) { groupOrder.push(key); groups.set(key, { name: p.chapter || UNGROUPED_CHAPTER_NAME, pages: [] }); }
    groups.get(key).pages.push(p);
  }
  return { groupOrder, groups };
}

// splitGroupsIntoChunks + Teil-Split übergrosser Abschnitte: ./chunking.js (pure).

// Buchtext für Single-Pass-KI-Calls: ein `<kapitel pfad>` je Gruppe, darin die
// `<abschnitt titel>`-Blöcke. Format und Begründung: ./book-text-format.js.
function buildSinglePassBookText(groups, groupOrder) {
  return formatBook(groups, groupOrder);
}

module.exports = {
  BATCH_SIZE, chunkLimitsFor, fitsSinglePass, resolveExtractSinglePassLimit,
  loadOrderedBookContents, idMapsFromContents,
  loadPageContents, groupByChapter, splitGroupsIntoChunks, halveChunkPages, pageSigSuffix, buildSinglePassBookText,
};
