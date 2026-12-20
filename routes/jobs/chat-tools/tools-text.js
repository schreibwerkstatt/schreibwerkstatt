'use strict';
// Text-fokussierte Tools: Seiten + Kapiteltexte laden, Volltext-/Regex-Suche,
// Zitate via Offset oder Pattern, Dialogerkennung. Die
// semantische Suche (search_similar) liegt in tools-similar.js.

const { readSections } = require('../shared/section-reader');
const contentStore = require('../../../lib/content-store');
const { htmlToPlainText, htmlToPlainTextWithMsgRanges } = require('../../../lib/html-text');
const { findDialogRanges } = require('../../../lib/page-index');
const { buildFigureNamePatterns, escapeRegex } = require('../../../lib/figure-name-patterns');
const searchIndex = require('../../../lib/search');
const semanticRetrieval = require('../../../lib/semantic-retrieval');
const {
  MAX_CHARS_PER_PAGE,
  DEFAULT_CHARS_PER_PAGE,
  MAX_SEARCH_RESULTS,
  MAX_PAGES_PER_FETCH,
  SEARCH_SNIPPET_CONTEXT,
  _truncateResult,
  resultCapFor,
  _findFigure,
  toolHint,
  clampInt,
  zeitraumFilter,
} = require('./shared');

// Kein Treffer für eine Wortfolge (Literal mit mehreren Wörtern, Regex mit
// Leerzeichen/Platzhaltern) sagt nur, dass DIESE Formulierung fehlt. Das Modell
// las das als «kommt nicht vor» und antwortete falsch, obwohl der Gegenstand im
// Text stand — anders formuliert. Der Hinweis hängt am Ergebnis, nicht in der
// Beschreibung: er kostet nur dann Tokens, wenn der Fehlschluss droht.
function _emptyResultHint(pattern, ctx) {
  if (!/\s/.test(pattern)) return '';
  const alt = toolHint(ctx, 'search_similar', ' oder nach Bedeutung mit `search_similar`');
  return 'Keine Treffer für diese WORTFOLGE — das heisst nicht, dass der Gegenstand fehlt, nur diese Formulierung. '
    + `Bevor du schliesst, dass etwas nicht vorkommt: breiter suchen, mit einzelnen Kernwörtern als Alternativen (regex, z.B. «Chef|Vorgesetzt»)${alt}.`;
}
const { tolerantLiteralSource } = require('../../../lib/quote-verify');
const { regexScan, REGEX_TIMEOUT_MS, REGEX_MAX_PATTERN } = require('./regex-scan');
const {
  listPagesForPassageSearch,
  getPageWithChapter,
  listPagesForDialogue,
  getLatestPageCheck,
} = require('../../../db/book-chat/text');

// ── search_passages ───────────────────────────────────────────────────────────

// Literal-Muster: tolerant wie die Zitat-Prüfung (lib/quote-verify.js) — der Text
// hier ist htmlToPlainText («Bist du da ?»), das Modell kennt ihn aus get_pages
// («Bist du da?»). Ohne diese Toleranz meldete es ein vorhandenes Zitat als fehlend.
function _buildSearchRegex(pattern, regex) {
  if (!regex) return new RegExp(tolerantLiteralSource(pattern), 'gi');
  return new RegExp(pattern, 'gi');
}

// Maximale Anzahl Kandidaten-Seiten aus FTS5, die im Literal-Pfad zuerst
// gescannt werden (bm25-sortiert, ggf. reranked).
const SEARCH_FTS_CANDIDATE_LIMIT = 200;

// Pro Kandidatenseite an den Reranker gegebener Volltext-Ausschnitt. Deckelt die
// Payload — der Cross-Encoder braucht keinen ganzen Kapitelroman, um die Relevanz
// zu einem Suchmuster einzuschätzen.
const RERANK_DOC_MAXCHARS = 2000;

async function tool_search_passages(input, ctx) {
  const pattern = (input.pattern || '').trim();
  if (!pattern) return { error: 'pattern fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'pattern' } };
  const isRegex = !!input.regex;
  const maxResults = clampInt(input.max_results, 10, 1, MAX_SEARCH_RESULTS);
  if (isRegex && pattern.length > REGEX_MAX_PATTERN) {
    return { error: `pattern zu lang (max ${REGEX_MAX_PATTERN}).`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'pattern' } };
  }

  let re;
  try { re = _buildSearchRegex(pattern, isRegex); }
  catch (e) { return { error: `Ungueltiges Regex-Muster: ${e.message}`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'pattern' } }; }

  // FTS5 ordnet im Literal-Pfad nur die Scan-Reihenfolge (Kandidaten zuerst),
  // es schliesst nichts aus: der Index matcht Wortanfaenge, das Muster ist ein
  // Teilstring («Haus» in «Hinterhaus», «z.B.»). Ein Ausschluss liesse das Modell
  // eine Stelle als fehlend melden, die im Text steht.
  let candidatePageIds = null;
  let ftsUsed = false;
  if (!isRegex) {
    const { hits } = searchIndex.query(pattern, {
      bookId: ctx.bookId,
      kinds:  ['page'],
      limit:  SEARCH_FTS_CANDIDATE_LIMIT,
    });
    candidatePageIds = hits.map(h => h.entity_id);
    ftsUsed = true;
  }

  const zf = zeitraumFilter(ctx, input.zeitraum);
  if (zf?.error) return zf;
  const pages = listPagesForPassageSearch(ctx.bookId, {
    chapterId: Number.isInteger(input.chapter_id) ? input.chapter_id : null,
    pageId:    Number.isInteger(input.page_id)    ? input.page_id    : null,
  }).filter(p => !zf || zf.pageIds.has(p.page_id));

  let orderedPages = pages;
  if (candidatePageIds?.length) {
    const rank = new Map(candidatePageIds.map((id, i) => [id, i]));
    const candidates = pages.filter(p => rank.has(p.page_id))
      .sort((a, b) => rank.get(a.page_id) - rank.get(b.page_id));
    const rest = pages.filter(p => !rank.has(p.page_id));
    let ranked = candidates;

    // Reranking (falls aktiv): den bm25-Kandidatenpool per Cross-Encoder gegen
    // das Suchmuster nach Bedeutung umsortieren, bevor gescannt wird. Bei
    // natürlichsprachlichen Mustern landen so die relevantesten Seiten zuerst im
    // Scan (wichtig wegen max_results-/Deadline-Cut). Die Literal-/Regex-Treffer
    // bleiben unangetastet — es wird nur die Scan-Reihenfolge geschärft, nichts
    // verworfen. Non-fatal: Endpunkt aus/nicht erreichbar → bm25-Reihenfolge.
    const order = await semanticRetrieval.rerankOrder(
      pattern,
      ranked.map(p => htmlToPlainText(p.body_html || '').slice(0, RERANK_DOC_MAXCHARS)),
      { signal: ctx.jobSignal },
    );
    if (order) ranked = order.map(i => ranked[i]);
    orderedPages = ranked.concat(rest);
  }

  const results = [];
  const snippet = (p, text, index, len, match) => {
    const start = Math.max(0, index - SEARCH_SNIPPET_CONTEXT);
    const end   = Math.min(text.length, index + len + SEARCH_SNIPPET_CONTEXT);
    return {
      page_id:   p.page_id,
      page_name: p.page_name,
      chapter_id: p.chapter_id,
      offset:    index,
      match,
      snippet:   (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
    };
  };

  // Regex-Lauf am Zeitdeckel: mit Treffern davor ein Teilergebnis samt Hinweis
  // (die restlichen Abschnitte sind ungeprüft), ohne Treffer ein Fehler.
  let regexTimeout = false;
  if (isRegex) {
    const texts = orderedPages.map(p => htmlToPlainText(p.body_html || ''));
    const scan = await regexScan(re.source, texts, maxResults, ctx.jobSignal);
    if (scan.timeout && !scan.matches.length) {
      return {
        error: `Regex-Suche nach ${REGEX_TIMEOUT_MS / 1000} s abgebrochen — das Muster ist zu aufwendig (verschachtelte Wiederholungen). Vereinfache es oder suche wörtlich.`,
        errorKey: 'chat.toolError.regexTimeout',
      };
    }
    regexTimeout = !!scan.timeout;
    for (const m of scan.matches) results.push(snippet(orderedPages[m.t], texts[m.t], m.index, m.len, m.text));
  }

  const deadline = Date.now() + 3000;

  outer: for (const p of (isRegex ? [] : orderedPages)) {
    if (Date.now() > deadline) break;
    if (ctx.jobSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const text = htmlToPlainText(p.body_html || '');
    if (!text) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      results.push(snippet(p, text, m.index, m[0].length, m[0]));
      if (results.length >= maxResults) break outer;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  }

  const emptyHint = !results.length && !regexTimeout && !(zf && !zf.pageIds.size) ? _emptyResultHint(pattern, ctx) : '';

  return _truncateResult({
    pattern,
    regex: isRegex,
    ...(emptyHint ? { hint: emptyHint } : {}),
    ...(ftsUsed ? { fts: true } : {}),
    ...(Number.isInteger(input.chapter_id) ? { chapter_id: input.chapter_id } : {}),
    ...(Number.isInteger(input.page_id)    ? { page_id:    input.page_id    } : {}),
    ...(zf ? { zeitraum: `${zf.range.from}..${zf.range.to}`, pages_in_range: zf.pageIds.size } : {}),
    ...(zf && !zf.pageIds.size ? { hint: 'Kein datierter Abschnitt in diesem Zeitraum — das heisst nicht, dass nichts geschah, sondern dass es keinen Eintrag dazu gibt.' } : {}),
    // Am Trefferdeckel bricht der Scan ab: dahinter liegende Abschnitte sind
    // ungeprüft. Ohne das Signal hält das Modell die Liste für alle Fundstellen und
    // stützt eine Negativaussage («kommt nirgends vor») darauf.
    ...(results.length >= maxResults ? {
      capped: true,
      hint: `Trefferdeckel (max_results=${maxResults}) erreicht — weitere Treffer möglich, die Abschnitte nach dem letzten Treffer sind UNGEPRÜFT. Für eine Aussage «kommt nicht vor» das Muster enger fassen, per chapter_id/page_id eingrenzen${maxResults < MAX_SEARCH_RESULTS ? ` oder max_results erhöhen (max. ${MAX_SEARCH_RESULTS})` : ''}.`,
    } : {}),
    ...(regexTimeout ? {
      incomplete: true,
      hint: `Regex-Suche nach ${REGEX_TIMEOUT_MS / 1000} s abgebrochen — nur die Treffer bis dahin; spätere Abschnitte sind UNGEPRÜFT (nicht «ohne Treffer»). Muster vereinfachen, wörtlich suchen oder per chapter_id/page_id eingrenzen.`,
    } : {}),
    results,
    ...(orderedPages.length === 0 && !zf
      ? { note: 'Keine indizierten Abschnitte im Buch — Reindex oder Sync ausfuehren.' }
      : {}),
  });
}

// ── Seiten-Fenster (get_pages / get_chapter_text) ─────────────────────────────

// Lange Abschnitte (ein Kapitel am Stück, 20–60k Zeichen) passen nicht in ein
// Werkzeug-Ergebnis. Statt nur den Anfang zu liefern, gibt es ein Fenster ab
// `offset` (Zeichen im zurückgegebenen Text) und `next_offset` zum Weiterlesen.
// Der Schnitt fällt auf eine Wortgrenze (Space oder Umbruch), wenn eine in den letzten
// WINDOW_WORD_SNAP Zeichen liegt. Pure, unit-getestet.
const WINDOW_WORD_SNAP = 200;

function pageWindow(text, offset, maxChars) {
  const t = String(text || '');
  const total = t.length;
  const start = Math.min(Math.max(0, Number.isInteger(offset) ? offset : 0), total);
  let end = Math.min(total, start + Math.max(1, maxChars));
  let next = end;
  if (end < total) {
    // Letzter Leerraum vor `end` — Space oder Absatz-/Zeilenumbruch (der Text trägt Absätze).
    let sp = end;
    while (sp > start && !/\s/.test(t[sp])) sp--;
    if (sp > start && end - sp <= WINDOW_WORD_SNAP) { end = sp; next = sp + 1; }
  }
  return {
    text: t.slice(start, end),
    ...(start > 0 ? { offset: start } : {}),
    page_chars: total,
    truncated: end < total,
    ...(end < total ? { next_offset: next } : {}),
    ...(Number.isInteger(offset) && offset >= total && total > 0 ? { offset_beyond_end: true } : {}),
  };
}

// Text-Deckel pro Abschnitt. Höchstens so viel, dass EIN Abschnitt samt Metadaten
// unter den Ergebnis-Deckel des Loops passt: sonst kürzte _truncateResult den
// Text nachträglich (Stufe 2), und next_offset zeigte hinter Text, den das Modell
// nie gesehen hat. Mehrere Abschnitte kürzt der Deckel über das pages-Array
// (ganze Abschnitte fallen weg, truncated_fields meldet es) — der Text bleibt exakt.
const WINDOW_META_RESERVE = 1500;
function _perPageChars(requested, ctx) {
  const fitCap = Math.floor((resultCapFor(ctx) - WINDOW_META_RESERVE) * 0.9);
  const want = Number.isInteger(requested) && requested > 0 ? requested : DEFAULT_CHARS_PER_PAGE;
  return Math.max(500, Math.min(MAX_CHARS_PER_PAGE, fitCap, Math.max(500, want)));
}

const WINDOW_HINT = 'Mindestens ein Abschnitt ist gekürzt (truncated) — mit offset=next_offset weiterlesen.';

// ── get_pages ─────────────────────────────────────────────────────────────────

const LATEST_CHECK_STILANALYSE_CHARS = 600;

function _latestCheckForPage(pageId, userEmail) {
  const row = getLatestPageCheck(pageId, userEmail || null);
  if (!row) return null;
  const stil = row.stilanalyse || null;
  return {
    checked_at:  row.checked_at,
    error_count: row.error_count ?? 0,
    fazit:       row.fazit || null,
    stilanalyse: stil && stil.length > LATEST_CHECK_STILANALYSE_CHARS
      ? stil.slice(0, LATEST_CHECK_STILANALYSE_CHARS) + '…'
      : stil,
    model:       row.model || null,
  };
}

async function tool_get_pages(input, ctx) {
  const ids = Array.isArray(input.ids) ? input.ids.filter(n => Number.isInteger(n)) : [];
  if (!ids.length) return { error: 'ids fehlen oder leer', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'ids' } };
  const limit = Math.min(MAX_PAGES_PER_FETCH, ids.length);
  const maxChars = _perPageChars(input.max_chars_per_page, ctx);
  const offset = Number.isInteger(input.offset) && input.offset > 0 ? input.offset : 0;
  const toFetch = ids.slice(0, limit);
  // Buch-Scope über die Gliederung: die ids kommen vom Modell (und damit indirekt
  // aus jeder Userfrage). Eine Seite eines fremden Buchs wird wie eine fehlende
  // gemeldet — ohne Inhalt und ohne Hinweis, dass sie existiert.
  const { sections, missing } = await readSections(ctx.bookId, {
    pageIds: toFetch, userEmail: ctx.userEmail, signal: ctx.jobSignal,
  });
  const results = sections.map(sec => {
    const latestCheck = _latestCheckForPage(sec.id, ctx.userEmail);
    return {
      page_id: sec.id,
      page_name: sec.title,
      chapter_name: sec.chapterName,
      ...(sec.depth > 1 ? { chapter_path: sec.chapterPath } : {}),
      ...pageWindow(sec.text, offset, maxChars),
      ...(latestCheck ? { latest_check: latestCheck } : {}),
    };
  });
  const dropped = ids.length - toFetch.length;
  return _truncateResult({
    ...(results.some(r => r.truncated) ? { hint: WINDOW_HINT } : {}),
    pages: results,
    ...(missing.length ? { missing } : {}),
    ...(dropped > 0 ? { dropped, note: `${dropped} weitere IDs ignoriert (max ${MAX_PAGES_PER_FETCH} pro Aufruf).` } : {}),
  });
}

// ── get_chapter_text ─────────────────────────────────────────────────────────

// Lesereihenfolge aus der Gliederung (contentStore.bookOutline). Standardmässig
// samt Unterkapiteln: «Kapitel 2» meint das Kapitel mit allem, was darin steht —
// ein Oberkapitel ohne eigene Abschnitte lieferte sonst gar keinen Text.
async function tool_get_chapter_text(input, ctx) {
  const chapterId = input?.chapter_id;
  if (!Number.isInteger(chapterId)) return { error: 'chapter_id fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'chapter_id' } };
  const outline = await contentStore.bookOutline(ctx.bookId);
  const chapter = outline.find(n => n.type === 'chapter' && n.id === chapterId);
  if (!chapter) return { error: 'Kapitel nicht im aktuellen Buch.', errorKey: 'chat.toolError.chapterNotInBook' };

  const includeSub = input?.include_subchapters !== false;
  const subchapters = outline
    .filter(n => n.type === 'chapter' && n.id !== chapterId && n.chapter_ids.includes(chapterId))
    .map(n => ({ chapter_id: n.id, chapter_name: n.name, depth: n.depth, parent_chapter_id: n.parent_id }));
  const pageRows = contentStore.chapterPages(outline, chapterId, { includeSubchapters: includeSub });
  const head = {
    chapter_id:   chapter.id,
    chapter_name: chapter.name,
    depth:        chapter.depth,
    ...(chapter.depth > 1 ? { chapter_path: contentStore.formatChapterPath(chapter.path) } : {}),
    ...(subchapters.length ? { subchapters, include_subchapters: includeSub } : {}),
  };
  if (!pageRows.length) return { ...head, pages: [], total_pages: 0 };

  const maxPages = Math.min(MAX_PAGES_PER_FETCH,
    Math.max(1, Number.isInteger(input?.max_pages) ? input.max_pages : pageRows.length));
  const maxCharsPerPage = _perPageChars(input?.max_chars_per_page, ctx);
  const offset = Number.isInteger(input?.offset) && input.offset > 0 ? input.offset : 0;
  const toFetch = pageRows.slice(0, maxPages);
  const dropped = pageRows.length - toFetch.length;

  const { sections, missing } = await readSections(ctx.bookId, {
    pageIds: toFetch.map(r => r.id), outline, userEmail: ctx.userEmail, signal: ctx.jobSignal,
  });
  const rowById = new Map(toFetch.map(r => [r.id, r]));
  const results = sections.map(sec => {
    const row = rowById.get(sec.id);
    return {
      page_id:   sec.id,
      page_name: row.name,
      // Abschnitt eines Unterkapitels: sein direktes Kapitel mitnennen.
      ...(row.chapter_id !== chapterId ? { chapter_id: row.chapter_id, chapter_name: row.path[row.path.length - 1] } : {}),
      ...pageWindow(sec.text, offset, maxCharsPerPage),
    };
  });

  return _truncateResult({
    ...head,
    total_pages:  pageRows.length,
    ...(results.some(r => r.truncated) ? { hint: WINDOW_HINT } : {}),
    pages:        results,
    ...(missing.length ? { missing } : {}),
    ...(dropped > 0 ? { dropped, note: `${dropped} weitere Abschnitte nicht geladen (max ${maxPages}); in Lesereihenfolge${toolHint(ctx, 'get_pages', ' via get_pages')} nachladen.` } : {}),
  });
}

// ── quote_passage ─────────────────────────────────────────────────────────────

const QUOTE_DEFAULT_CONTEXT = 80;
const QUOTE_MAX_LENGTH      = 800;
const QUOTE_MAX_CONTEXT     = 300;

async function _quoteByOffset(input, ctx) {
  const pageId = input?.page_id;
  const offset = input?.offset;
  const length = input?.length;
  if (!Number.isInteger(pageId)) return { error: 'page_id fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'page_id' } };
  if (!Number.isInteger(offset) || offset < 0) return { error: 'offset (>= 0) fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'offset' } };
  if (!Number.isInteger(length) || length <= 0) return { error: 'length (> 0) fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'length' } };
  if (length > QUOTE_MAX_LENGTH) return { error: `length zu gross (max ${QUOTE_MAX_LENGTH}).`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'length' } };

  const contextChars = Math.min(QUOTE_MAX_CONTEXT, Math.max(0, Number.isInteger(input?.context_chars) ? input.context_chars : QUOTE_DEFAULT_CONTEXT));

  const pageRow = getPageWithChapter(pageId);
  if (!pageRow || pageRow.book_id !== ctx.bookId) {
    return { error: 'Abschnitt nicht im aktuellen Buch.', errorKey: 'chat.toolError.pageNotInBook' };
  }
  if (ctx.jobSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const pd = await contentStore.loadPage(pageId);
  const text = htmlToPlainText(pd.html || '');
  if (offset >= text.length) {
    return { error: `offset (${offset}) liegt ausserhalb des Texts (Laenge ${text.length}).`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'offset' } };
  }
  const end = Math.min(text.length, offset + length);
  const quote = text.slice(offset, end);
  const before = contextChars ? text.slice(Math.max(0, offset - contextChars), offset) : '';
  const after  = contextChars ? text.slice(end, Math.min(text.length, end + contextChars)) : '';

  return {
    page_id:      pageId,
    page_name:    pageRow.page_name,
    chapter_id:   pageRow.chapter_id || null,
    chapter_name: pageRow.chapter_name || null,
    offset,
    length:       end - offset,
    page_chars:   text.length,
    quote,
    ...(before ? { before } : {}),
    ...(after  ? { after  } : {}),
    ...(end - offset < length ? { clamped_to_eot: true } : {}),
  };
}

// ── quote_passage, pattern-Weg ──────────────────────────────────────────────────────────────

const QUOTE_MATCH_DEFAULT_CONTEXT = 80;
const QUOTE_MATCH_MAX_PATTERN     = 800;

async function _quoteByPattern(input, ctx) {
  const pageId  = input?.page_id;
  const pattern = (input?.pattern || '').toString();
  if (!Number.isInteger(pageId)) return { error: 'page_id fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'page_id' } };
  if (!pattern)                  return { error: 'pattern fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'pattern' } };
  if (pattern.length > QUOTE_MATCH_MAX_PATTERN) {
    return { error: `pattern zu lang (max ${QUOTE_MATCH_MAX_PATTERN}).`, errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'pattern' } };
  }
  const occurrence   = Number.isInteger(input?.occurrence) && input.occurrence >= 1 ? input.occurrence : 1;
  const contextChars = Math.min(QUOTE_MAX_CONTEXT, Math.max(0,
    Number.isInteger(input?.context_chars) ? input.context_chars : QUOTE_MATCH_DEFAULT_CONTEXT));

  const pageRow = getPageWithChapter(pageId);
  if (!pageRow || pageRow.book_id !== ctx.bookId) {
    return { error: 'Abschnitt nicht im aktuellen Buch.', errorKey: 'chat.toolError.pageNotInBook' };
  }
  if (ctx.jobSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const pd = await contentStore.loadPage(pageId);
  const text = htmlToPlainText(pd.html || '');

  // Tolerant wie search_passages (Leerraum vor Satzzeichen, Anführungs-/Strichformen):
  // die Treffer-Länge kann darum vom Muster abweichen.
  const re = new RegExp(tolerantLiteralSource(pattern), 'gi');
  const indices = [];
  const lengths = [];
  for (let m; (m = re.exec(text)) !== null;) {
    indices.push(m.index);
    lengths.push(m[0].length);
    if (m[0].length === 0) re.lastIndex++;
    if (indices.length >= 5000) break;
  }
  if (indices.length === 0) {
    return {
      error: 'pattern nicht gefunden.', errorKey: 'chat.toolError.patternNotFound',
      page_id:    pageId,
      page_chars: text.length,
      total_matches: 0,
    };
  }
  if (occurrence > indices.length) {
    return {
      error: `Nur ${indices.length} Treffer im Abschnitt (occurrence=${occurrence}).`, errorKey: 'chat.toolError.patternNotFound',
      page_id:    pageId,
      total_matches: indices.length,
    };
  }
  const idx    = indices[occurrence - 1];
  const length = lengths[occurrence - 1];
  const end    = idx + length;
  const quote  = text.slice(idx, end);
  const before = contextChars ? text.slice(Math.max(0, idx - contextChars), idx) : '';
  const after  = contextChars ? text.slice(end, Math.min(text.length, end + contextChars)) : '';

  return {
    page_id:      pageId,
    page_name:    pageRow.page_name,
    chapter_id:   pageRow.chapter_id || null,
    chapter_name: pageRow.chapter_name || null,
    offset:       idx,
    length,
    page_chars:   text.length,
    quote,
    occurrence,
    total_matches: indices.length,
    ...(before ? { before } : {}),
    ...(after  ? { after  } : {}),
  };
}

// ── quote_passage ────────────────────────────────────────────────────────────
// Ein Werkzeug, zwei Wege: offset+length (aus Such-/Dialog-Treffern) oder pattern
// (der Server sucht die Stelle selbst). offset gewinnt, wenn beides kommt — dann
// zitiert das Modell eine Stelle, deren Koordinaten es schon kennt.

function tool_quote_passage(input, ctx) {
  const byPattern = !Number.isInteger(input?.offset) && typeof input?.pattern === 'string' && input.pattern !== '';
  return byPattern ? _quoteByPattern(input, ctx) : _quoteByOffset(input, ctx);
}

// ── get_dialogue ──────────────────────────────────────────────────────────────

const DIALOGUE_DEFAULT_LIMIT  = 30;
const DIALOGUE_MAX_LIMIT      = 100;
const DIALOGUE_CONTEXT_CHARS  = 80;
const DIALOGUE_SPEAKER_WINDOW = 100;

function _figureNamePatterns(figRow) {
  const names = [];
  if (figRow.name) names.push(figRow.name);
  if (figRow.kurzname && figRow.kurzname !== figRow.name) names.push(figRow.kurzname);
  return names;
}

// Absenderzeile einer Nachricht nennt die Figur (Name, Kurzname, Namensteile,
// ganze Woerter) — dieselbe Zuordnung wie der Figuren-Idiolekt
// (lib/lexicon/idiolect.js#_figureGroups).
function _senderRe(figRow) {
  const pats = buildFigureNamePatterns(figRow.name, figRow.kurzname).map(p => escapeRegex(p.text));
  return pats.length ? new RegExp(`(?<![\\p{L}\\p{M}])(?:${pats.join('|')})(?![\\p{L}\\p{M}])`, 'iu') : null;
}

// Mit Figur: eine Nachricht mit Absender gehoert genau diesem Absender (Name im
// Umfeld zaehlt dann nicht — im Chat steht oft der Name des Gegenuebers daneben);
// ohne Absender und bei Rede im Erzaehltext entscheidet das Namens-Umfeld.
function _dialogueMatchesFigure(text, [a, b], sender, { figNames, senderRe }) {
  if (sender) return !!senderRe && senderRe.test(sender);
  const winStart = Math.max(0, a - DIALOGUE_SPEAKER_WINDOW);
  const winEnd   = Math.min(text.length, b + DIALOGUE_SPEAKER_WINDOW);
  const ctxLower = text.slice(winStart, winEnd).toLowerCase();
  return figNames.some(n => ctxLower.includes(n));
}

function tool_get_dialogue(input, ctx) {
  const limit = clampInt(input?.limit, DIALOGUE_DEFAULT_LIMIT, 1, DIALOGUE_MAX_LIMIT);
  const minLen = clampInt(input?.min_length, 4, 1);

  let figRow = null;
  let figNames = null;
  if (input?.figur_id || input?.figur_name) {
    figRow = _findFigure(input, ctx);
    if (!figRow) return { error: 'Figur nicht gefunden', errorKey: 'chat.toolError.figureNotFound' };
    figNames = _figureNamePatterns(figRow).map(n => n.toLowerCase());
  }
  const figMatch = figNames ? { figNames, senderRe: _senderRe(figRow) } : null;

  const pages = listPagesForDialogue(ctx.bookId, {
    chapterId: Number.isInteger(input?.chapter_id) ? input.chapter_id : null,
    pageId:    Number.isInteger(input?.page_id)    ? input.page_id    : null,
  });
  if (!pages.length) return { results: [], hint: 'Keine Abschnitte im Scope.' };

  const results = [];
  let totalFound = 0;
  // Ohne Figur endet die Suche am Limit (Kosten) — die Gesamtzahl ist dann unbekannt.
  let stoppedEarly = false;
  for (let pi = 0; pi < pages.length; pi++) {
    const p = pages[pi];
    const { text, msgRanges, msgSenders } = htmlToPlainTextWithMsgRanges(p.body_html);
    // Nachricht → Absender (lib/html-text.js, Regel wie msgUtterances). Eine
    // Nachricht beginnt ihren Dialog-Bereich: findDialogRanges legt nur
    // Ueberlappendes zusammen, und Nachrichten trennt mindestens ein Leerzeichen.
    const senderAt = new Map(msgRanges.map(([s], i) => [s, msgSenders[i]]));
    const ranges = findDialogRanges(text, msgRanges);
    for (const [a, b] of ranges) {
      const segment = text.slice(a, b).trim();
      if (segment.length < minLen) continue;
      const sender = senderAt.get(a) || null;
      if (figMatch && !_dialogueMatchesFigure(text, [a, b], sender, figMatch)) continue;
      totalFound++;
      if (results.length >= limit) continue;
      const before = text.slice(Math.max(0, a - DIALOGUE_CONTEXT_CHARS), a).trim();
      const after  = text.slice(b, Math.min(text.length, b + DIALOGUE_CONTEXT_CHARS)).trim();
      results.push({
        page_id:    p.page_id,
        page_name:  p.page_name,
        chapter_id: p.chapter_id,
        offset:     a,
        length:     b - a,
        text:       segment,
        ...(sender ? { sender } : {}),
        before:     before || null,
        after:      after  || null,
      });
    }
    if (results.length >= limit && !figNames) {
      stoppedEarly = pi < pages.length - 1;
      break;
    }
  }

  // Zusammenfassung vor der Liste (strukturierte Kürzung halbiert nur die Liste).
  return _truncateResult({
    ...(figRow ? { figur: { fig_id: figRow.fig_id, name: figRow.name } } : {}),
    ...(stoppedEarly
      ? { total_results: null, total_unknown: true, truncated: true, shown: results.length }
      : { total_results: totalFound, ...(totalFound > results.length ? { truncated: true, shown: results.length } : {}) }),
    hint: 'Heuristische Dialog-Erkennung (Anfuehrungszeichen, Speech-Verb+Doppelpunkt, Em-Dash, Nachrichten eines SMS-/Chat-Verlaufs). Einfache gerade Quotes werden ignoriert.'
      + (stoppedEarly ? ` Suche am Limit beendet — weitere Abschnitte nicht durchsucht, Gesamtzahl unbekannt (Abschnitt/Kapitel eingrenzen oder limit erhöhen, max ${DIALOGUE_MAX_LIMIT}).` : ''),
    results,
  });
}

module.exports = {
  tool_search_passages,
  tool_get_pages,
  tool_get_chapter_text,
  tool_quote_passage,
  tool_get_dialogue,
  pageWindow,
};
