'use strict';
// Recherche-Einträge und Quellen, die eindeutig an DIESEM Abschnitt hängen —
// Kontext des Abschnitts-Chats (docs/chats/abschnitts-chat.md#abschnitts-chat):
//   - Recherche: am Abschnitt verknüpft (research_item_links; ein Einabschnitts-
//     Kapitel ist derselbe Ort, db/research-items.js#itemIdsAtPlace) oder mit einem
//     Befund des Recherche-Abgleichs in diesem Abschnitt (research_item_findings).
//     Archivierte und verworfene Einträge fallen weg.
//   - Quellen: im Abschnitt belegt (source_citations = Beleg-Marker im Text) und
//     dem Buch zugeordnet.
// Bewusst NICHT: Verknüpfungen am Kapitel (gelten für jeden Abschnitt darunter)
// und Beats (sie haben keine Verknüpfung zum Abschnitt, nur automatisch gefundene
// Fundstellen). Hier wird nur geladen; Form und Zeichendeckel macht
// public/js/prompts/page-chat-kontext.js.

const { itemIdsAtPlace } = require('../../../db/research-items');
const { findingsAtPage } = require('../../../db/research-findings');
const { listResearchItemsFiltered, researchUrlsByItem } = require('../../../db/book-chat/research');
const { listPageCitations, isSourceLinked, getSource } = require('../../../db/sources');

const _person = (p) => p?.literal || [p?.family, p?.given].filter(Boolean).join(', ');

/**
 * @returns {Array<{ kind, status, title, body, source, url, verknuepft: boolean,
 *   befunde: Array<{ typ, stelle, erklaerung }> }>}  Einträge mit Befund zuerst.
 */
function loadPageRecherche(bookId, pageId) {
  const linked = new Set(itemIdsAtPlace(bookId, { pageId }));
  const befundeBy = new Map();
  for (const f of findingsAtPage(bookId, pageId)) {
    if (!befundeBy.has(f.item_id)) befundeBy.set(f.item_id, []);
    befundeBy.get(f.item_id).push({ typ: f.typ, stelle: f.stelle, erklaerung: f.erklaerung || '' });
  }
  const ids = [...new Set([...linked, ...befundeBy.keys()])];
  if (!ids.length) return [];
  const { rows } = listResearchItemsFiltered(bookId, { ids });
  const urlsBy = researchUrlsByItem(rows.map(r => r.id));
  return rows
    .filter(r => r.status !== 'verworfen')
    .map(r => ({
      kind: r.kind,
      status: r.status,
      title: r.title || r.doc_name || '',
      body: r.body || '',
      source: r.source || '',
      url: (urlsBy.get(r.id) || [])[0] || '',
      verknuepft: linked.has(r.id),
      befunde: befundeBy.get(r.id) || [],
    }))
    .sort((a, b) => (b.befunde.length > 0) - (a.befunde.length > 0));
}

/**
 * @returns {Array<{ type, authors: string[], et_al, year, title, container_title,
 *   publisher, pages, url, note, oton_role, oton_channel, oton_date, oton_auth, belege }>}
 *   in Textreihenfolge (erster Beleg zuerst).
 */
function loadPageQuellen(bookId, pageId) {
  const out = [];
  for (const c of listPageCitations(pageId)) {
    if (!isSourceLinked(bookId, c.source_id)) continue;
    const s = getSource(c.source_id, bookId);
    if (!s) continue;
    out.push({
      type: s.csl_type,
      authors: (s.authors || []).map(_person).filter(Boolean),
      et_al: !!s.authors_et_al,
      year: s.year || null,
      title: s.title || '',
      container_title: s.container_title || null,
      publisher: s.publisher || null,
      pages: s.pages || null,
      url: s.url || null,
      note: s.note || null,
      oton_role: s.oton_role || null,
      oton_channel: s.oton_channel || null,
      oton_date: s.oton_date || null,
      oton_auth: s.oton_auth || null,
      belege: c.count || 0,
    });
  }
  return out;
}

module.exports = { loadPageRecherche, loadPageQuellen };
