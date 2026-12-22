// Sprung zu den Kommentaren eines Share-Links in die passende Owner-Leiste:
// Seiten-Share → Notebook-Leseansicht der Seite (Event `comments-rail:goto`),
// Buch-/Kapitel-Share → Bucheditor (Event `book-editor:goto-comment`). Beide
// Leisten öffnen dann den ersten offenen Thread dieses Links.
// Konsumenten: Share-Links-Karte («Kommentare anzeigen», share-links-card.js)
// und der Hash-Router (Direktlink `#book/<id>/kommentare/<token>` aus der
// Benachrichtigungs-Mail, app-hash-router/apply.js).

import { fetchJson } from '../utils.js';
import { EVT } from '../events.js';

/**
 * @param {object} app  Root-Komponente (window.__app)
 * @param {{ token: string, kind: string, page_id?: number|null }} link
 * @returns {Promise<{ ok: true } | { error: 'pageGone' }>}
 */
export async function openShareLinkComments(app, link) {
  if (link.kind === 'chapter' || link.kind === 'book') {
    if (!app.showBookEditorCard) await app.toggleBookEditorCard?.();
    window.dispatchEvent(new CustomEvent(EVT.BOOK_EDITOR_GOTO_COMMENT, { detail: { token: link.token } }));
    return { ok: true };
  }
  const pageId = link.page_id;
  if (!pageId) return { error: 'pageGone' };
  // Abwarten: bei geschlossener Editor-Karte setzt selectPage currentPage erst
  // nach Partials + Prefetch. Danach noch einen Task verzögern, damit der
  // Seitenwechsel-Reset der Leiste (commentRailVisible=false im currentPage-
  // Watcher) zuerst läuft und das Öffnen gewinnt.
  await app.gotoPageById(pageId);
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent(EVT.COMMENTS_RAIL_GOTO, { detail: { token: link.token } }));
  }, 0);
  return { ok: true };
}

/** Direktlink: Link per Token unter den sichtbaren Links des Buchs suchen und
 *  anspringen. Unbekannter Token (fremd, gelöscht) → Statusmeldung. */
export async function openShareLinkCommentsByToken(app, bookId, token) {
  let links = [];
  try { links = await fetchJson(`/share/api/links?book_id=${encodeURIComponent(bookId)}`); } catch { links = []; }
  const link = Array.isArray(links) ? links.find(l => l.token === token) : null;
  const res = link ? await openShareLinkComments(app, link) : { error: 'linkGone' };
  if (res.error) app.setStatus?.(app.t(res.error === 'pageGone' ? 'share.comments.pageGone' : 'share.comments.linkGone'), true, 6000);
  return res;
}
