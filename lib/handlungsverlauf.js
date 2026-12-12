'use strict';
// Handlungsverlauf: die Inhaltsangaben je Abschnitt (page_summaries,
// docs/inhaltsangaben.md) in Lesereihenfolge, samt Kapitelpfad. Die eine Quelle
// für alle, die das Buch als Abfolge von Geschehen brauchen statt als Volltext:
// die fünf Chats, Exposé, Finetune-Export. Formatiert wird im Prompt-Modul
// public/js/prompts/handlungsverlauf.js (Kürzung nach Nähe zum Fokus).
//
// `inhalt: null` = keine Angabe (Abschnitt leer oder noch nicht zusammengefasst),
// `stale` = Text seit der Angabe gespeichert. Die Zähler gelten fürs ganze Buch.

/**
 * Pure: Gliederung (contentStore.bookOutline) + summaryMap → Verlauf.
 * @returns {{ items: Array<{page_id, page_name, chapter_id, path: string[], inhalt: string|null, stale: boolean}>,
 *             total: number, missing: number, stale: number }}
 */
function buildHandlungsverlauf(outline, summaries) {
  const items = [];
  let missing = 0, stale = 0;
  for (const n of outline || []) {
    if (n.type !== 'page') continue;
    const s = summaries.get(n.id);
    if (!s) missing++;
    else if (s.stale) stale++;
    items.push({
      page_id: n.id, page_name: n.name || '', chapter_id: n.chapter_id ?? null,
      path: n.path || [], inhalt: s ? s.inhalt : null, stale: !!s?.stale,
    });
  }
  return { items, total: items.length, missing, stale };
}

/** Verlauf eines Buchs. Wirft nicht für ein Buch ohne Angaben (items mit inhalt null). */
async function loadHandlungsverlauf(bookId) {
  // Lazy: der pure Teil bleibt ohne DB ladbar (Unit-Test).
  const contentStore = require('./content-store');
  const { summaryMap } = require('../db/page-summaries');
  const outline = await contentStore.bookOutline(bookId);
  return buildHandlungsverlauf(outline, summaryMap(bookId));
}

module.exports = { buildHandlungsverlauf, loadHandlungsverlauf };
