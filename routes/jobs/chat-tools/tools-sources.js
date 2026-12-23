'use strict';
// Quellen-Werkzeug der Chats: die dem Buch zugeordneten Quellen (Literatur,
// O-Töne — das Quellenverzeichnis, docs/quellen.md) mit ihren Belegstellen im
// Text. Ohne source_id die Liste, mit source_id das Detail. Rein lesend.
// Liste/Detail/Belegstellen über die Facade db/sources.js, Stellen-Filter in
// db/book-chat/sources.js.

const {
  TEXT_FIELDS, listSources, isSourceLinked, getSource, listSourceCitations, getSourceDocText,
} = require('../../../db/sources');
const { sourceIdsAtPlace } = require('../../../db/book-chat/sources');
const { clampInt, pagedList, assertScope, clip, toolHint } = require('./shared');

const NOTE_SNIPPET = 200;
const DOC_TEXT_MAX = 8000;

const _person = (p) => p?.literal || [p?.family, p?.given].filter(Boolean).join(', ');
const _persons = (list) => (list || []).map(_person).filter(Boolean);
const _lc = (v) => String(v ?? '').toLocaleLowerCase('de');

// Personen + «und andere», kompakt: Flag nur, wenn gesetzt.
function _people(s) {
  return {
    authors: _persons(s.authors),
    ...(s.authors_et_al ? { authors_et_al: true } : {}),
    ...(s.editors?.length ? { editors: _persons(s.editors) } : {}),
    ...(s.editors_et_al ? { editors_et_al: true } : {}),
  };
}

// Freitext-Suche über die Felder, die ein Autor zur Wiedererkennung nennt.
function _matches(s, needle) {
  const hay = [
    s.title, s.container_title, s.citekey, s.publisher, s.note, s.year,
    ..._persons(s.authors), ..._persons(s.editors), ...(s.tags || []),
  ].map(_lc).join('\n');
  return hay.includes(needle);
}

function _listView(s) {
  return {
    id: s.id,
    ...(s.citekey ? { citekey: s.citekey } : {}),
    type: s.csl_type,
    ..._people(s),
    year: s.year || null,
    title: s.title || '',
    ...(s.container_title ? { container_title: s.container_title } : {}),
    ...(s.tags?.length ? { tags: s.tags } : {}),
    cite_count: s.cite_count,
    cite_pages: s.cite_pages,
    ...(s.note ? { note: clip(s.note, NOTE_SNIPPET) } : {}),
    ...(s.has_doc ? { has_doc: true } : {}),
    ...(s.archived ? { archived: true } : {}),
  };
}

// ── list_sources ─────────────────────────────────────────────────────────────
function tool_list_sources(input, ctx) {
  const sourceId = clampInt(input.source_id, 0, 0);
  if (sourceId) return _detail(sourceId, ctx);

  const chapterId = clampInt(input.chapter_id, 0, 0);
  const pageId = clampInt(input.page_id, 0, 0);
  const scopeErr = assertScope(ctx, { chapterId: chapterId || null, pageId: pageId || null });
  if (scopeErr) return scopeErr;

  let rows = listSources(ctx.bookId, { includeArchived: true });
  const total = rows.length;
  if (pageId || chapterId) {
    const at = new Set(sourceIdsAtPlace(ctx.bookId, pageId ? { pageId } : { chapterId }));
    rows = rows.filter(s => at.has(s.id));
  }
  const q = _lc(input.q).trim();
  if (q) rows = rows.filter(s => _matches(s, q));

  const filtered = !!(pageId || chapterId || q);
  return pagedList(input, ctx, {
    head: {
      total,
      ...(filtered ? { matched: rows.length } : {}),
      uncited: rows.filter(s => !s.cite_count).length,
    },
    key: 'sources',
    items: rows.map(_listView),
  });
}

function _detail(sourceId, ctx) {
  if (!isSourceLinked(ctx.bookId, sourceId)) {
    return { error: `Quelle ${sourceId} ist diesem Buch nicht zugeordnet.`, errorKey: 'chat.toolError.notFound' };
  }
  const s = getSource(sourceId, ctx.bookId);
  if (!s) return { error: 'Quelle nicht gefunden.', errorKey: 'chat.toolError.notFound' };

  const fields = {};
  for (const f of TEXT_FIELDS) if (s[f]) fields[f] = s[f];
  const belege = listSourceCitations(sourceId, ctx.bookId).map(c => ({
    page_id: c.page_id,
    page_name: c.page_name || '',
    ...(c.chapter_id ? { chapter_id: c.chapter_id, chapter_name: c.chapter_name || '' } : {}),
    count: c.count,
  }));

  // Langes PDF: Kappung ausweisen statt still schneiden (wie read_research_item).
  const docText = s.has_doc ? String(getSourceDocText(sourceId) || '') : '';
  const docTruncated = docText.length > DOC_TEXT_MAX;
  const pageHint = toolHint(ctx, 'get_pages', ' Den Wortlaut einer Belegstelle liest get_pages mit der page_id.') || '';
  return {
    id: s.id,
    type: s.csl_type,
    ..._people(s),
    ...fields,
    ...(s.tags?.length ? { tags: s.tags } : {}),
    ...(s.archived ? { archived: true } : {}),
    cite_count: s.cite_count,
    quote_chars: s.quote_chars,
    paraphrase_count: s.paraphrase_count,
    ...(belege.length ? { hinweis: `Belegstellen in Buch-Reihenfolge.${pageHint}` } : {}),
    belege,
    ...(s.has_doc ? { doc_name: s.doc_name || '' } : {}),
    ...(docText ? {
      doc_text: docText.slice(0, DOC_TEXT_MAX),
      doc_chars: docText.length,
      doc_truncated: docTruncated,
      ...(docTruncated ? { doc_hinweis: `Nur die ersten ${DOC_TEXT_MAX} von ${docText.length} Zeichen des angehängten Dokuments.` } : {}),
    } : {}),
  };
}

module.exports = { tool_list_sources };
