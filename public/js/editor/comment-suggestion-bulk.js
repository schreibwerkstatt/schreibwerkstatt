// Mehrere Änderungsvorschläge eines Abschnitts auf einmal übernehmen
// (docs/word-review.md → «Alle annehmen»). Gleicher Ablauf wie der einzelne
// Entscheid in comment-rail-suggestion.js, nur gebündelt: Abschnitt frisch
// laden, die Vorschläge nacheinander anwenden (je genau ein Treffer im
// verankerten Block, comment-suggestion.js), EINMAL mit Versionsprüfung
// speichern, danach die Entscheide festhalten. Ein Vorschlag, dessen Stelle
// nicht (mehr) eindeutig passt, bleibt offen und wird gemeldet.
//
// Konsumenten: «Alle annehmen» der Notebook-Leseansicht (editor/comments-rail.js)
// und der Word-Rücklauf in der Word-Export-Karte (cards/docx-review-slice.js).

import { sendJson, stripFocusArtefacts } from '../utils.js';
import { contentRepo } from '../repo/content.js';
import { savePage } from './shared/page-api.js';
import { applySuggestionToHtml, sortSuggestionsForApply } from './comment-suggestion.js';

/**
 * @param {{ pageId: number, pageName?: string, suggestions: Array<{ id, anchor_bid, anchor_quote, suggestion_text, suggestion_kind }> }} p
 * @returns {Promise<{ accepted: number[], skipped: Array<{ id, reason }>, saved: object|null, html: string|null, conflict?: boolean, statusFailed?: number[] }>}
 */
export async function acceptSuggestionsOnPage({ pageId, pageName, suggestions }) {
  const page = await contentRepo.loadPage(pageId, { fresh: true });
  let html = stripFocusArtefacts(page.html || '');
  const accepted = [];
  const skipped = [];
  let changed = false;
  // Nach Anlage-Reihenfolge: mehrere Einfügungen am selben Block kommen so in
  // der Reihenfolge des Rücklaufs an (comment-suggestion.js#insertAfter/#insertBefore).
  for (const s of sortSuggestionsForApply(suggestions)) {
    const res = applySuggestionToHtml(html, {
      bid: s.anchor_bid, quote: s.anchor_quote, replacement: s.suggestion_text, kind: s.suggestion_kind,
    });
    if (res.reason === 'alreadyApplied') { accepted.push(s); continue; }
    if (res.reason) { skipped.push({ id: s.id, reason: res.reason }); continue; }
    html = res.html;
    changed = true;
    accepted.push(s);
  }
  let saved = null;
  if (changed) {
    try {
      saved = await savePage(pageId, {
        html, pageName: page.name || pageName, source: 'review', expectedUpdatedAt: page.updated_at || null,
      });
    } catch (e) {
      if (e?.status === 409) return { accepted: [], skipped, saved: null, html: null, conflict: true };
      throw e;
    }
    window.__app?._syncPageStatsAfterSave?.({ id: pageId, updated_at: saved?.updated_at || null }, html);
  }
  // Text steht — Entscheide festhalten. Scheitert einer, bleibt er offen; ein
  // erneutes «Alle annehmen» erkennt den Text als übernommen (alreadyApplied).
  const statusFailed = [];
  for (const s of accepted) {
    try {
      await sendJson(`/share/api/comments/${s.id}/suggestion`, 'PATCH', { state: 'accepted', expected_text: s.suggestion_text });
    } catch {
      statusFailed.push(s.id);
    }
  }
  return {
    accepted: accepted.map(s => s.id).filter(id => !statusFailed.includes(id)),
    skipped, saved, html: changed ? html : null, statusFailed,
  };
}
