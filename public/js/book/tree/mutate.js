import { isChapterItem, findChapterItem } from './chapter-items.js';
import { dateInsertIndex, diaryDayKey } from '../diary-date.js';

// Der EINZIGE Ort, der `nav.tree` und `nav.pages` umbaut (Gate:
// tests/unit/tree-mutate.test.mjs): Bauplan der Baum-Eintraege, Einfuegen,
// Entfernen, Umbenennen, Umsortieren. Reine Funktionen auf dem `nav`-Store —
// Server-Call, Rueckfrage, Events und Klappzustand bleiben beim Aufrufer.
// Danach gehoert `finishTreeChange`.
//
// Ordnungs-Invariante von nav.tree: flach, aber DEPTH-FIRST — Solo-Seiten
// zuerst, dann Kapitel in Lese-Reihenfolge, Sub-Kapitel direkt hinter ihrem
// Parent. Der Seitenbaum (app.js#filteredTree) filtert nur und rendert in
// Array-Reihenfolge. Deshalb wird der Tree NIE global nach `priority` sortiert:
// priority ist die Position INNERHALB des Parents und wuerde Sub-Kapitel aus
// ihrem Parent herausreissen. Neue Items werden stattdessen an der berechneten
// Stelle eingefuegt.
// nav.pages folgt derselben Lese-Reihenfolge, Seiten ohne Kapitel zuerst.

// ── Bauplan ───────────────────────────────────────────────────────────────
// Felder UND ihre Reihenfolge sind Teil des Bauplans: `_buildTreeFromResponse`
// vergleicht den stehenden Baum per JSON mit dem neuen (utils/same-data.js).

/** Kapitel-Item aus dem Server-Shape `{ id, name, position, excluded? }`. */
export function makeChapterItem(chapter, {
  depth = 1, parentId = null, open = true, hasChildren = false, pages = [],
} = {}) {
  return {
    type: 'chapter',
    id: chapter.id,
    name: chapter.name,
    priority: chapter.position ?? Number.MAX_SAFE_INTEGER,
    depth,
    parent_id: parentId,
    excluded: !!chapter.excluded,
    open,
    solo: false,
    hasChildren,
    pages,
  };
}

/** Wrapper-Item einer Seite ohne Kapitel. */
export function makeSoloItem(page) {
  return {
    type: 'chapter',
    id: 'solo-' + page.id,
    name: page.name,
    priority: page.priority ?? Number.MAX_SAFE_INTEGER,
    depth: 1,
    parent_id: null,
    open: true,
    solo: true,
    pages: [page],
  };
}

// ── Abschluss ─────────────────────────────────────────────────────────────

/**
 * Nach jeder Aenderung: Sortier-Indexe neu bauen (zaehlt zugleich die Baum-
 * Revision hoch, tree/build.js) und auf Wunsch die Kapitel-Summen. `root` = die
 * Alpine-Root-Komponente.
 */
export function finishTreeChange(root, { stats = false } = {}) {
  root._rebuildTreeOrderMaps?.();
  if (stats) root._refreshChapterStats?.();
}

/**
 * Neue Array-Identitaet fuer nav.pages (gleiche Elemente): der Tagebuch-
 * Kalender cacht darauf (diary-calendar.js, `cache.pagesRef`) und keyt auf den
 * Seitennamen — noetig nach In-Place-Aenderungen an Bestand oder Namen.
 */
export function touchPages(nav) {
  nav.pages = [...nav.pages];
}

export function setTree(nav, { pages, tree }) {
  nav.pages = pages;
  nav.tree = tree;
}

export function clearTree(nav) {
  setTree(nav, { pages: [], tree: [] });
}

// ── Kapitel ───────────────────────────────────────────────────────────────

// `afterChapterId` → direkt hinter dieses Kapitel UND seinen kompletten Subtree.
// `beforeChapterId` → an dessen Position (Fallback, wenn es kein Vorgaenger-
// Kapitel gibt). Ohne beides → ans Ende (neues Top-Level-Kapitel ist
// depth-first das letzte Item).
export function insertChapterItem(tree, item, { afterChapterId = null, beforeChapterId = null } = {}) {
  const idxOf = (id) => tree.findIndex(
    i => isChapterItem(i) && String(i.id) === String(id));
  if (afterChapterId != null) {
    const at = idxOf(afterChapterId);
    if (at >= 0) {
      const anchorDepth = tree[at].depth || 1;
      let end = at + 1;
      while (end < tree.length && (tree[end].depth || 1) > anchorDepth) end++;
      const next = [...tree];
      next.splice(end, 0, item);
      return next;
    }
  }
  if (beforeChapterId != null) {
    const at = idxOf(beforeChapterId);
    if (at >= 0) {
      const next = [...tree];
      next.splice(at, 0, item);
      return next;
    }
  }
  return [...tree, item];
}

/**
 * Frisch angelegtes Kapitel einhaengen; liefert das Item aus dem Baum. Waehrend
 * des Server-Roundtrips kann der leise Nachzug (tree/catchup.js) den Baum
 * ersetzt haben — bringt er das Kapitel schon mit, wird nichts doppelt eingefuegt.
 */
export function addChapter(nav, created, { depth, parentId, afterChapterId, beforeChapterId } = {}) {
  const existing = findChapterItem(nav.tree, created.id);
  if (existing) return existing;
  nav.tree = insertChapterItem(nav.tree, makeChapterItem(created, { depth, parentId }), { afterChapterId, beforeChapterId });
  return findChapterItem(nav.tree, created.id);
}

/** Kapitel-Item entfernen; der Parent verliert ggf. sein letztes Unterkapitel. */
export function removeChapter(nav, chapterId) {
  const item = findChapterItem(nav.tree, chapterId);
  if (!item) return false;
  const parentId = item.parent_id ?? null;
  nav.tree = nav.tree.filter(it => !(isChapterItem(it) && String(it.id) === String(chapterId)));
  const parent = findChapterItem(nav.tree, parentId);
  if (parent) parent.hasChildren = nav.tree.some(it => isChapterItem(it) && it.parent_id === parentId);
  return true;
}

/** Name am Baum-Item und an den `chapterName`-Aliasen seiner Abschnitte. */
export function renameChapter(nav, chapterId, name) {
  const item = findChapterItem(nav.tree, chapterId);
  if (item) item.name = name;
  for (const p of nav.pages) {
    if (String(p.chapter_id) === String(chapterId)) p.chapterName = name;
  }
  return item;
}

// ── Abschnitte ────────────────────────────────────────────────────────────

/**
 * Abschnitt in ein Kapitel einhaengen (Baum + Flat-Liste); liefert ihn
 * dekoriert. `item` muss aus dem LEBENDEN Baum stammen. `byDate`: zwischen die
 * datierten Nachbarn statt ans Kapitelende (Tagebuch-Kalender, Gegenstueck zu
 * `by_date` am Server).
 */
export function addPageToChapter(nav, item, created, { byDate = false } = {}) {
  // Hat der Nachzug den Abschnitt schon aus dem Server-Baum geholt, nicht
  // doppelt einhaengen (doppelter x-for-Key, doppelte Zeile).
  const existing = nav.pages.find(p => p.id === created.id);
  const page = existing || {
    ...created,
    priority: created.position, // Sort-Alias wie decoratePage (tree/build.js)
    chapterName: item.name,
  };
  const siblings = item.pages || [];
  const dayKey = byDate ? diaryDayKey(page.name) : null;
  const slot = dayKey
    ? dateInsertIndex(siblings.map(p => diaryDayKey(p.name)), dayKey) : siblings.length;
  if (!existing) {
    // Die neue Seite gehoert hinter die letzte Seite ihres Kapitels, nicht ans
    // Buchende. Ist das Kapitel leer, zaehlt die letzte Seite des naechsten
    // Vorgaengers mit Seiten (nav.tree ist depth-first).
    let anchorId = null;
    for (let i = nav.tree.indexOf(item); i >= 0 && anchorId == null; i--) {
      const prev = nav.tree[i] === item ? siblings.slice(0, slot) : nav.tree[i].pages;
      if (prev?.length) anchorId = prev[prev.length - 1].id;
    }
    const pages = [...nav.pages];
    const at = anchorId != null ? pages.findIndex(p => p.id === anchorId) : -1;
    pages.splice(at + 1, 0, page);
    nav.pages = pages;
  }
  // Reassignment statt push: Property-Set auf `.pages` triggert die
  // Alpine-Watcher zuverlässig — nested-Array-push tut das nicht immer.
  if (!siblings.some(p => p.id === page.id)) {
    item.pages = [...siblings.slice(0, slot), page, ...siblings.slice(slot)];
  }
  return page;
}

/** Abschnitt ohne Kapitel: hinter die bestehenden, vor alle Kapitel. */
export function addSoloPage(nav, created) {
  const page = {
    ...created, chapter_id: null, chapterName: null,
    priority: created.position ?? created.priority ?? null,
  };
  let atTree = 0;
  while (atTree < nav.tree.length && nav.tree[atTree].solo) atTree++;
  nav.tree.splice(atTree, 0, makeSoloItem(page));
  let atPages = 0;
  while (atPages < nav.pages.length && !nav.pages[atPages].chapter_id) atPages++;
  nav.pages.splice(atPages, 0, page);
  return page;
}

/** Nur in die Flat-Liste (Kapitel fehlt im Baum): der Baum folgt beim Reload. */
export function addLoosePage(nav, page) {
  nav.pages = [...nav.pages, page];
}

/** Abschnitt aus Baum und Flat-Liste entfernen; `false`, wenn er nirgends stand. */
export function removePage(nav, id) {
  let removed = false;
  const pi = nav.pages.findIndex(p => p.id === id);
  if (pi >= 0) { nav.pages.splice(pi, 1); removed = true; }
  for (let i = nav.tree.length - 1; i >= 0; i--) {
    const it = nav.tree[i];
    if (it.solo && it.pages?.[0]?.id === id) {
      nav.tree.splice(i, 1);
      removed = true;
      continue;
    }
    const j = (it.pages || []).findIndex(p => p.id === id);
    if (j >= 0) { it.pages.splice(j, 1); removed = true; }
  }
  if (removed) touchPages(nav);
  return removed;
}

/** Abschnitt umbenennen, samt Wrapper-Item einer Seite ohne Kapitel. */
export function renamePage(nav, pageId, name) {
  let found = false;
  for (const p of nav.pages) if (p.id === pageId) { p.name = name; found = true; }
  for (const it of nav.tree) {
    if (it.solo && it.pages?.[0]?.id === pageId) it.name = name;
    for (const p of it.pages || []) if (p.id === pageId) p.name = name;
  }
  if (found) touchPages(nav);
  return found;
}

// ── Umsortieren (Buchorganizer, book-organizer/mirror.js) ─────────────────

/** Stabil nach Rang je Item-ID; unbekannte Items behalten ihre Folge am Ende. */
export function sortTreeItems(nav, rank) {
  const tail = Infinity;
  const of = (it) => rank.get(it.id) ?? tail;
  nav.tree.sort((a, b) => { const x = of(a), y = of(b); return x === y ? 0 : x - y; });
}

export function sortPages(nav, compare) {
  nav.pages.sort(compare);
}

/** `pages` eines Kapitel-Items aus nav.pages neu ableiten. */
export function rebuildChapterPages(nav, chapterId) {
  const item = findChapterItem(nav.tree, chapterId);
  if (!item) return;
  item.pages = nav.pages
    .filter(p => p.chapter_id === chapterId)
    .sort((a, b) => (a.priority || 0) - (b.priority || 0));
}

/** Alle Wrapper-Items neu anlegen; die Stelle bestimmt danach `sortTreeItems`. */
export function replaceSoloItems(nav, pageIds) {
  for (let i = nav.tree.length - 1; i >= 0; i--) {
    if (nav.tree[i].solo) nav.tree.splice(i, 1);
  }
  for (const id of pageIds) {
    const page = nav.pages.find(p => p.id === id);
    if (page) nav.tree.push(makeSoloItem(page));
  }
}
