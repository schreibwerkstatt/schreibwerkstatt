// Sprung zu den Kommentaren eines Share-Links in die passende Owner-Leiste:
// Seiten-Share → Notebook-Leseansicht der Seite (Event `comments-rail:goto`),
// Buch-/Kapitel-Share → Bucheditor (Event `book-editor:goto-comment`). Beide
// Leisten öffnen dann den ersten offenen Thread dieses Links.
// Dazu die Sprünge ohne bestimmten Link: openPageComments (Plakette im Baum) und
// openFirstReaderComment (Übersicht «Nächste Schritte»).
// Konsumenten: Share-Links-Karte («Kommentare anzeigen», share-links-card.js)
// und der Hash-Router (Direktlink `#book/<id>/kommentare/<token>` aus der
// Benachrichtigungs-Mail, app-hash-router/apply.js).

import { fetchJson } from '../utils.js';
import { EVT } from '../events.js';
import { openOrClaim, watchNav } from '../app/nav-intent.js';

// Statt eines Tokens: der erste offene Thread, egal von welchem Link.
export const ANY_LINK = '*';

/**
 * @param {object} app  Root-Komponente (window.__app)
 * @param {{ token: string, kind: string, page_id?: number|null }} link
 * @returns {Promise<{ ok: boolean } | { error: 'pageGone' }>}
 */
export async function openShareLinkComments(app, link) {
  if (link.kind === 'chapter' || link.kind === 'book') {
    await openOrClaim(app, 'showBookEditorCard', () => app.toggleBookEditorCard?.());
    if (!app.showBookEditorCard) return { ok: false };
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
  // Wechsel abgebrochen (ungespeicherte Änderungen): nicht die Leiste des alten
  // Abschnitts öffnen. Wird das Ziel gerade bearbeitet, gibt es keine Leiste.
  if (String(app.currentPage?.id ?? '') !== String(pageId)) return { ok: false };
  if (app.editMode) { app.setStatus?.(app.t('share.comments.editingHint'), false, 6000); return { ok: false }; }
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent(EVT.COMMENTS_RAIL_GOTO, { detail: { token: link.token } }));
  }, 0);
  return { ok: true };
}

/** Leiste des Abschnitts öffnen, erster offener Kommentar gewählt (egal von welchem Link). */
export function openPageComments(app, pageId) {
  return openShareLinkComments(app, { kind: 'page', page_id: Number(pageId), token: ANY_LINK });
}

/** Erster Abschnitt in Lesereihenfolge mit einem offenen Leser-Kommentar. */
export function openFirstReaderComment(app) {
  const counts = Alpine.store('badges').shareCommentCounts || {};
  const page = (Alpine.store('nav').pages || []).find(p => counts[p.id] > 0);
  return page ? openPageComments(app, page.id) : null;
}

/** Direktlink: Link per Token unter den sichtbaren Links des Buchs suchen und
 *  anspringen. Unbekannter Token (fremd, gelöscht) → Statusmeldung. */
export async function openShareLinkCommentsByToken(app, bookId, token) {
  let links = [];
  const current = watchNav(app);
  try { links = await fetchJson(`/share/api/links?book_id=${encodeURIComponent(bookId)}`); } catch { links = []; }
  // Inzwischen etwas anderes angeklickt: das gilt.
  if (!current()) return { ok: false };
  const link = Array.isArray(links) ? links.find(l => l.token === token) : null;
  const res = link ? await openShareLinkComments(app, link) : { error: 'linkGone' };
  if (res.error) app.setStatus?.(app.t(res.error === 'pageGone' ? 'share.comments.pageGone' : 'share.comments.linkGone'), true, 6000);
  return res;
}
