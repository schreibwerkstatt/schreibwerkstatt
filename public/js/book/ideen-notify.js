// Nachzug nach einer Idee, die NICHT aus Ideen-Karte oder Ideen-Board kam
// (Chat-Vorschlag, festgehaltener Analyse-Befund): Seitenbaum-Plakette, Zähler
// des offenen Abschnitts bzw. Kapitels und Neuladen einer offenen Ideen-Karte.
// Karte und Board ziehen ihre eigenen Zähler selbst nach (book/ideen.js,
// ideen-board/) — wer von aussen schreibt, geht über diese zwei Funktionen.

import { EVT } from '../events.js';

/**
 * Plakette + Zähler des Ankers nachziehen (+1: neue Idee ist offen, −1: eine
 * offene ist abgeschlossen). Gleiche Maps wie book/ideen.js#_setTreeIdeenCount.
 * Buch-Idee (kein Anker): nichts zu zählen.
 */
export function bumpIdeenCount({ page_id: pageId, chapter_id: chapterId }, delta = 1) {
  const isPage = pageId != null;
  const id = isPage ? pageId : chapterId;
  if (id == null) return;
  const mapKey = isPage ? 'ideenCounts' : 'chapterIdeenCounts';
  const badges = window.Alpine?.store('badges');
  if (badges) {
    const next = { ...(badges[mapKey] || {}) };
    const n = Math.max(0, (next[id] || 0) + delta);
    if (n > 0) next[id] = n; else delete next[id];
    badges[mapKey] = next;
  }
  const app = window.__app;
  if (!app) return;
  const bump = (v) => Math.max(0, (v || 0) + delta);
  if (isPage && app.currentPage?.id === id) app.currentPageIdeenOpenCount = bump(app.currentPageIdeenOpenCount);
  if (!isPage && app.ideenChapterId === id) app.currentChapterIdeenOpenCount = bump(app.currentChapterIdeenOpenCount);
}

/** Ideen-Karte (falls offen) lädt neu — am Server wurde geschrieben. */
export function notifyIdeenChanged() {
  const bookId = parseInt(window.Alpine?.store('nav')?.selectedBookId, 10) || null;
  window.dispatchEvent(new CustomEvent(EVT.IDEEN_CHANGED, { detail: { bookId } }));
}
