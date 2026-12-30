'use strict';
// Textlücken: angelegte Kapitel und Abschnitte ohne Text MITTEN im Buch — für die
// Buchbewertung und die Kontinuitätsprüfung (Prompt-Block:
// public/js/prompts/luecken-block.js).
//
// Why: der Loader lässt leere Abschnitte weg. Ohne diese Liste folgt für das Modell
// Kapitel 6 direkt auf Kapitel 4, und es wertet den fehlenden Text als Sprung im
// Text. Leere Kapitel NACH dem letzten Text sind im unfertigen Buch die Fortsetzung
// (review-context.js#trailingUnwrittenChapters), keine Lücke; erst im
// abgeschlossenen Buch zählen sie mit (`includeEnd`).

const contentStore = require('../../lib/content-store');
const { NON_TEXT_BLOCK_RE } = require('../../lib/druckreife');
const { BATCH_SIZE } = require('./shared/loader');
const { pageTextForAi } = require('./shared/book-text-format');

const MAX_LUECKEN = 20;
const MAX_NOTIZ = 80;

/** Lücken in Lesereihenfolge. Pure.
 *
 *  Ein Kapitel ist eine Lücke, wenn sein ganzer Teilbaum keinen Text hat; ein leerer
 *  Teilbaum zählt einmal, am obersten leeren Kapitel. Ein Oberkapitel mit
 *  geschriebenen Unterkapiteln ist keine. Leere Abschnitte zählen einzeln nur in
 *  Kapiteln mit Text.
 *
 *  @param {object} a
 *  @param {Array<{id, name, path, parent_id}>} a.chaptersFlat  depth-first
 *  @param {Array<{id, chapter_id, name}>} a.pages              Buchreihenfolge
 *  @param {Set<string>} a.writtenIds  Abschnitts-IDs mit Inhalt (auch Bildseiten)
 *  @param {Map<string,string>} [a.notizen]  Rest-Text zu kurzer Abschnitte
 *  @param {boolean} [a.includeEnd]    auch, was hinter dem letzten Text liegt
 *  @returns {Array<{art:'kapitel'|'abschnitt', name:string, kapitel?:string, vor:string|null, nach:string|null, notiz?:string}>}
 */
function findTextGaps({ chaptersFlat, pages, writtenIds, notizen = new Map(), includeEnd = false }) {
  const written = (p) => writtenIds.has(String(p.id));
  if (!pages.some(written)) return [];
  const key = (id) => (id == null ? '' : String(id));
  const pagesByChapter = new Map();
  for (const p of pages) {
    const k = key(p.chapter_id);
    if (!pagesByChapter.has(k)) pagesByChapter.set(k, []);
    pagesByChapter.get(k).push(p);
  }
  const own = (id) => pagesByChapter.get(key(id)) || [];
  // Depth-first: rückwärts gelaufen sind die Kinder vor ihrem Oberkapitel fertig.
  const hasText = new Map();
  const notizOf = new Map();
  for (const c of [...chaptersFlat].reverse()) {
    const k = key(c.id);
    const parent = key(c.parent_id);
    if (own(c.id).some(written)) hasText.set(k, true);
    const notiz = own(c.id).map(p => notizen.get(String(p.id))).find(Boolean) || notizOf.get(k);
    if (notiz) notizOf.set(k, notiz);
    if (!parent) continue;
    if (hasText.get(k)) hasText.set(parent, true);
    if (notiz) notizOf.set(parent, notiz);
  }

  const label = (c) => c.path || c.name;
  const withOwnText = chaptersFlat.map(c => own(c.id).some(written));
  const lastChapter = withOwnText.lastIndexOf(true);
  const nextChapter = new Array(chaptersFlat.length).fill(null);
  for (let i = chaptersFlat.length - 1, next = null; i >= 0; i--) {
    nextChapter[i] = next;
    if (withOwnText[i]) next = label(chaptersFlat[i]);
  }

  const out = [];
  const add = (gap, notiz) => out.push(notiz ? { ...gap, notiz } : gap);
  const addPages = (list, kapitel, isLast) => {
    const last = list.map(written).lastIndexOf(true);
    list.forEach((p, i) => {
      if (written(p) || (isLast && i > last && !includeEnd)) return;
      add({
        art: 'abschnitt', name: p.name, ...(kapitel ? { kapitel } : {}),
        vor: list.slice(0, i).reverse().find(written)?.name || null,
        nach: list.slice(i + 1).find(written)?.name || null,
      }, notizen.get(String(p.id)));
    });
  };

  addPages(own(null), null, lastChapter === -1);
  let prev = null;
  chaptersFlat.forEach((c, i) => {
    if (hasText.get(key(c.id))) {
      addPages(own(c.id), label(c), i === lastChapter);
    } else if ((c.parent_id == null || hasText.get(key(c.parent_id))) && (i < lastChapter || includeEnd)) {
      add({ art: 'kapitel', name: label(c), vor: prev, nach: nextChapter[i] }, notizOf.get(key(c.id)));
    }
    if (withOwnText[i]) prev = label(c);
  });
  return out;
}

/** Lädt die Abschnitte, die der Loader als zu kurz weggelassen hat, und bestimmt die
 *  Lücken. Bild-, Tabellen- und Diagrammseiten sind keine. null ohne Lücke.
 *
 *  @param {object} a
 *  @param {Array} a.pageContents  Ausgabe von loadPageContents
 *  @param {boolean} a.fertig      `book_settings.is_finished`
 *  @returns {Promise<{ fertig: boolean, gesamt: number, eintraege: object[] }|null>}
 */
async function loadTextGaps({ chaptersFlat, pages, pageContents, fertig, signal = null, log = null }) {
  const writtenIds = new Set(pageContents.map(p => String(p.id)));
  const missing = pages.filter(p => !writtenIds.has(String(p.id)));
  const notizen = new Map();
  if (missing.length) {
    try {
      const loaded = await contentStore.loadPagesBatch(missing, null, {
        batchSize: BATCH_SIZE, signal, onError: (_p, e) => { throw e; },
      });
      for (const pd of loaded) {
        if (NON_TEXT_BLOCK_RE.test(pd.html || '')) { writtenIds.add(String(pd.id)); continue; }
        const text = pageTextForAi(pd.html).replace(/\s+/g, ' ').trim();
        if (text) notizen.set(String(pd.id), text.slice(0, MAX_NOTIZ));
      }
    } catch (e) {
      // Zusatzwissen: ohne die Liste läuft die Prüfung wie bisher.
      if (e.name === 'AbortError') throw e;
      log?.warn(`Textlücken nicht bestimmbar (ignoriert): ${e.message}`);
      return null;
    }
  }
  const alle = findTextGaps({ chaptersFlat, pages, writtenIds, notizen, includeEnd: !!fertig });
  if (!alle.length) return null;
  log?.info(`Textlücken: ${alle.length} (${alle.filter(g => g.art === 'kapitel').length} Kapitel) – ${fertig ? 'Buch abgeschlossen, werden benannt' : 'Schreibstand, kein Befund'}.`);
  return { fertig: !!fertig, gesamt: alle.length, eintraege: alle.slice(0, MAX_LUECKEN) };
}

module.exports = { findTextGaps, loadTextGaps };
