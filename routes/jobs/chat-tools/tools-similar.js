'use strict';
// search_similar — semantische Ähnlichkeitssuche über die Embedding-Vektoren
// (semantic_chunks). Gegenstück zu search_passages (tools-text.js): findet nach
// BEDEUTUNG, nicht nach Wortlaut. Eigenes Modul, weil Snippet-Zentrierung und
// Offset-Rückrechnung in den Seitentext eigene Helfer brauchen.

const contentStore = require('../../../lib/content-store');
const { htmlToPlainText } = require('../../../lib/html-text');
const embed = require('../../../lib/embed');
const semanticRetrieval = require('../../../lib/semantic-retrieval');
const { _truncateResult, resolveEntityTitle, semanticIndexStatus, indexIncompleteFields, relevanceFields, clampInt, assertScope, zeitraumFilter } = require('./shared');
const { getPageWithChapter, listPageIdsInChapter } = require('../../../db/book-chat/text');
const { summaryMap } = require('../../../db/page-summaries');

// Markierung einer Inhaltsangabe, deren Abschnitt seither gespeichert wurde (wie list_chapters).
const STALE_MARK = '(veraltet) ';

// Snippet-Länge pro Treffer. Ein Chunk ist ~1500 Zeichen (lib/embed-chunk.js#CHUNK_CHARS).
// Bewusst gross: ein zu kurzes Snippet ist nur ein Zeiger, nach dem das Modell die
// Seite per get_pages nachladen MUSS — und dieser Volltext kostet ein Vielfaches der
// Passage, die die Frage schon beantwortet hätte. _truncateResult deckelt die
// Gesamtantwort weiterhin.
const SIMILAR_SNIPPET_CHARS     = 700;
const SIMILAR_SNIPPET_MAX_CHARS = 1500;
const { centeredSnippet } = require('../../../lib/snippet-window');
const { throwIfAborted } = require('../../../lib/abort.js');

// Buch-Kinds (Default) + Recherche-Material (nur auf ausdrücklichen Wunsch: Fremd-
// text aus Quellen/Notizen, keine Aussage des Buchs). `summary` = Inhaltsangabe eines
// Abschnitts (page_summaries): findet ein Geschehen auch, wenn der Text es nur
// umschreibt; Entitäts-ID = page_id.
const BOOK_KINDS = ['page', 'summary', 'scene', 'figure', 'location', 'fact'];
const ALLOWED_KINDS = [...BOOK_KINDS, 'research'];
// Treffertypen, die an einem Abschnitt hängen — nur sie lassen sich nach Kapitel
// oder Datum filtern (Entitäts-ID = page_id).
const PLACED_KINDS = ['page', 'summary'];

// centeredSnippet: Fenster um den Satz mit den meisten Anfrage-Wörtern —
// geteilt mit der Such-Karte und dem klassischen Buch-Chat (lib/snippet-window.js).

/**
 * Position eines Index-Ausschnitts im aktuellen Seitentext (htmlToPlainText, wie
 * quote_passage). Der Chunk ist whitespace-kollabiert, der Seitentext nicht —
 * gesucht wird darum auf einer kollabierten Kopie mit Rückabbildung der Offsets.
 * Erst der ganze Ausschnitt, sonst sein Anfang (die Seite kann seit dem Indexlauf
 * am Ende des Ausschnitts editiert worden sein). Pure, unit-getestet.
 * @returns {{ offset: number, length: number } | null}
 */
function locateInPageText(pageText, needle) {
  const src = String(pageText || '');
  const map = [];
  let norm = '';
  let lastSpace = true;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      if (lastSpace) continue;
      norm += ' '; map.push(i); lastSpace = true;
    } else {
      norm += ch; map.push(i); lastSpace = false;
    }
  }
  const n = String(needle || '').replace(/\s+/g, ' ').trim();
  if (n.length < 20) return null;
  let at = norm.indexOf(n);
  let len = n.length;
  if (at < 0) {
    const probe = n.slice(0, Math.min(80, Math.max(20, Math.floor(n.length / 2)))).trimEnd();
    at = norm.indexOf(probe);
    len = probe.length;
    if (at < 0) return null;
  }
  const offset = map[at];
  const endIdx = map[at + len - 1] + 1;
  return { offset, length: endIdx - offset };
}

async function tool_search_similar(input, ctx) {
  if (!embed.isEnabled()) return { error: 'Embedding-Backend nicht konfiguriert.', errorKey: 'chat.toolError.semanticUnavailable' };
  const query = (input.query || '').trim();
  if (!query) return { error: 'query fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'query' } };
  const kinds = Array.isArray(input.kinds) && input.kinds.length
    ? input.kinds.filter(k => ALLOWED_KINDS.includes(k)) : BOOK_KINDS;
  if (!kinds.length) return { error: `kinds: erlaubt sind ${ALLOWED_KINDS.join(', ')}.`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'kinds' } };
  const topK = clampInt(input.limit, 20, 1, 50);

  // Stellen-Filter (Kapitel samt Unterkapiteln, Datumsbereich): nur Abschnitte und
  // deren Inhaltsangaben tragen eine Stelle — Figuren, Orte und Fakten fallen dann
  // weg. Gefiltert wird vor dem topK-Schnitt (restrictTo), sonst blieben aus einem
  // kleinen Kapitel nur die Treffer übrig, die es buchweit unter die Besten schaffen.
  const chapterId = Number.isInteger(input.chapter_id) ? input.chapter_id : null;
  const scopeErr = assertScope(ctx, { chapterId });
  if (scopeErr) return scopeErr;
  const zf = zeitraumFilter(ctx, input.zeitraum);
  if (zf?.error) return zf;
  let restrictTo = null;
  let filteredKinds = kinds;
  if (chapterId != null || zf) {
    let ids = chapterId != null ? listPageIdsInChapter(ctx.bookId, chapterId) : null;
    if (zf) ids = (ids || [...zf.pageIds]).filter(id => zf.pageIds.has(id));
    filteredKinds = kinds.filter(k => PLACED_KINDS.includes(k));
    if (!filteredKinds.length) filteredKinds = ['page'];
    if (!ids.length) {
      return { query, count: 0, results: [], hint: zf
        ? 'Kein datierter Abschnitt in diesem Zeitraum (im Kapitel) — es gibt keinen Eintrag dazu.'
        : 'Das Kapitel hat keine Abschnitte.' };
    }
    restrictTo = Object.fromEntries(filteredKinds.map(k => [k, ids]));
  }

  // Volle Qualitäts-Pipeline (Retrieval → Hybrid-Fusion → Reranking), damit der
  // agentische Chat dieselben scharfen Treffer bekommt wie die Such-Karte — inkl.
  // mehrerer getrennter Passagen je Abschnitt (ein Kapitel am Stück hätte sonst nur
  // eine Fundstelle). Ein Abbruch ist kein Werkzeug-Fehler: weiterwerfen.
  // User-Scope VOR dem topK-Schnitt (semanticQuery#user): Analyse-Entitäten eines
  // Mitautors belegen sonst Plätze, die resolveEntityTitle danach leer räumt.
  let raw;
  try {
    raw = await semanticRetrieval.semanticQuery(ctx.bookId, query, {
      kinds: filteredKinds, topK, signal: ctx.jobSignal, perEntity: semanticRetrieval.PASSAGES_PER_ENTITY,
      user: ctx.userEmail ?? null, restrictTo, rerankGate: false,
    });
  }
  catch (e) {
    if (e?.name === 'AbortError') throw e;
    return { error: `Embedding-Endpunkt nicht erreichbar: ${e.message}`, errorKey: 'chat.toolError.semanticUnavailable' };
  }
  // Index-Stand: ein unvollständiger oder veralteter Index liefert nur einen Teil
  // des Buchs — das Modell muss das wissen, bevor es «nicht gefunden» als «kommt
  // nicht vor» liest.
  const indexStatus = await semanticIndexStatus(ctx.bookId, { kinds: filteredKinds, userEmail: ctx.userEmail ?? null });

  const snippetChars = clampInt(input.snippet_chars, SIMILAR_SNIPPET_CHARS, 120, SIMILAR_SNIPPET_MAX_CHARS);

  const pageTexts = new Map(); // page_id → Plaintext (eine Ladung pro Seite)
  let summaries = null;        // page_id → { stale } — erst beim ersten summary-Treffer
  const results = [];
  for (const h of raw) {
    // User-Scope: Szenen/Figuren/Orte/Fakten anderer Mitautoren fallen weg.
    const title = resolveEntityTitle(h.kind, h.entity_id, { userEmail: ctx.userEmail ?? null });
    if (title == null) continue; // gelöschte Entität → überspringen
    const { snippet, start, end } = centeredSnippet(h.text, query, snippetChars);
    // Relevanz für das Modell: Rang + roher Cosinus (stabil, 0–1). `score` der
    // Pipeline wechselt je nach aktiver Stufe die Skala (RRF ~0.03, Rerank, Cosinus)
    // und sähe als RRF-Wert irrelevant aus.
    const r = { kind: h.kind, entity_id: h.entity_id, title, snippet, ...relevanceFields(h, results.length + 1) };
    if (h.kind === 'summary') {
      // Inhaltsangabe: kein Wortlaut des Buchs — nur Zeiger auf den Abschnitt. Seit
      // der Angabe gespeichert → «(veraltet)» wie in list_chapters.
      const row = getPageWithChapter(h.entity_id);
      if (!row || row.book_id !== ctx.bookId) continue;
      summaries ??= summaryMap(ctx.bookId);
      if (summaries.get(h.entity_id)?.stale) r.snippet = STALE_MARK + r.snippet;
      r.page_id = h.entity_id;
      if (row.chapter_name) r.chapter_name = row.chapter_name;
    }
    if (h.kind === 'page') {
      const row = getPageWithChapter(h.entity_id);
      if (!row || row.book_id !== ctx.bookId) continue; // Geister-Chunk eines fremden Buchs
      if (row.chapter_name) r.chapter_name = row.chapter_name;
      throwIfAborted(ctx.jobSignal);
      if (!pageTexts.has(h.entity_id)) {
        let text = null;
        try { text = htmlToPlainText((await contentStore.loadPage(h.entity_id)).html || ''); }
        catch (e) { if (e?.name === 'AbortError') throw e; }
        pageTexts.set(h.entity_id, text);
      }
      const loc = pageTexts.get(h.entity_id) != null
        ? locateInPageText(pageTexts.get(h.entity_id), String(h.text || '').slice(start, end))
        : null;
      if (loc) { r.offset = loc.offset; r.length = loc.length; }
    }
    results.push(r);
  }
  return _truncateResult({
    query, count: results.length,
    ...(chapterId != null ? { chapter_id: chapterId } : {}),
    ...(zf ? { zeitraum: `${zf.range.from}..${zf.range.to}` } : {}),
    ...(restrictTo && filteredKinds.length < kinds.length ? { kinds_used: filteredKinds } : {}),
    ...indexIncompleteFields(indexStatus, ctx), results,
  });
}

module.exports = { tool_search_similar, centeredSnippet, locateInPageText };
