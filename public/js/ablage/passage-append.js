// Passage ans Ende eines anderen Abschnitts schreiben, ohne ihn zu öffnen
// (docs/ablage.md «Direkt in einen Abschnitt»). Gespeichert wird gegen den frisch
// geladenen Stand; hat dort in der Zwischenzeit jemand gespeichert, einmal neu.

import { contentRepo } from '../repo/content.js';
import { isPageConflict, savePage } from '../editor/shared/page-api.js';
import { isEmptyManuscript } from '../editor/shared/empty-content.js';
import { sendJson } from '../utils/net.js';

const IMG_REF_RE = /\/content\/page-image\/(\d+)/g;
const ADOPT_MAX = 50; // je Request, wie die Route images/adopt
const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'HR', 'FIGURE', 'TABLE', 'DIV']);

/** Passage als Blockfolge: loser Text (Markierung mitten im Absatz) wird ein Absatz. */
export function passageAsBlocks(html) {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body><div>${html}</div></body></html>`, 'text/html');
  const out = doc.createElement('div');
  let p = null;
  for (const node of Array.from(doc.body.firstElementChild.childNodes)) {
    if (node.nodeType === 1 && BLOCK_TAGS.has(node.tagName)) {
      p = null;
      out.appendChild(node);
    } else if (p || node.nodeType === 1 || (node.textContent || '').trim()) {
      if (!p) { p = doc.createElement('p'); out.appendChild(p); }
      p.appendChild(node);
    }
  }
  return out.innerHTML;
}

// Bilder gehören ihrem Abschnitt: erst eigene Kopien am Ziel, dann der Text.
async function adoptImages(pageId, html) {
  const ids = [...new Set([...html.matchAll(IMG_REF_RE)].map((m) => Number(m[1])))];
  const map = {};
  for (let i = 0; i < ids.length; i += ADOPT_MAX) {
    Object.assign(map, (await sendJson(`/content/pages/${pageId}/images/adopt`, 'POST', { ids: ids.slice(i, i + ADOPT_MAX) })).map);
  }
  return html.replace(IMG_REF_RE, (m, id) => (map[id] ? `/content/page-image/${map[id]}` : m));
}

/** Wirft bei jedem Fehler — dann steht am Ziel nichts Neues. Liefert den
 *  gespeicherten Abschnitt (`{ id, name, html, updated_at, … }`). */
export async function appendPassage(pageId, passageHtml) {
  const blocks = await adoptImages(pageId, passageAsBlocks(passageHtml));
  for (let attempt = 0; ; attempt++) {
    const page = await contentRepo.loadPage(pageId, { fresh: true });
    const html = isEmptyManuscript(page.html) ? blocks : page.html + blocks;
    try {
      const saved = await savePage(pageId, { html, keepName: true, source: 'main', expectedUpdatedAt: page.updated_at });
      return { ...page, html, updated_at: saved?.updated_at || page.updated_at };
    } catch (e) {
      if (attempt || !isPageConflict(e)) throw e;
    }
  }
}
