// Ausschluss-Kaskade im Browser: ein Kapitel ist von Export und Analyse
// ausgeschlossen, wenn es selbst ODER ein Vorfahre `excluded` trägt — dieselbe
// Regel wie serverseitig lib/load-contents.js#_excludedChapterIds. Pure.
// Gegated: tests/unit/chapter-excluded-single-place.test.mjs.

// Ein Zyklus in parent_id hinge sonst den Tab.
import { isChapterItem } from './tree/chapter-items.js';

const MAX_DEPTH = 64;

/** Kapitel des flachen Baums je ID (String-Schlüssel), ohne Solo-Wrapper. */
export function chapterIndex(tree) {
  const byId = new Map();
  for (const i of tree || []) if (isChapterItem(i)) byId.set(String(i.id), i);
  return byId;
}

/** Ist ein Vorfahre ausgeschlossen? (Das eigene Flag zählt hier nicht.) */
export function excludedByAncestor(item, byId) {
  let parentId = item?.parent_id;
  for (let guard = 0; parentId != null && guard < MAX_DEPTH; guard++) {
    const parent = byId.get(String(parentId));
    if (!parent) return false;
    if (parent.excluded) return true;
    parentId = parent.parent_id;
  }
  return false;
}

/** Kapitel samt Kaskade ausgeschlossen? */
export function isChapterExcluded(item, byId) {
  return !!item && (!!item.excluded || excludedByAncestor(item, byId));
}
