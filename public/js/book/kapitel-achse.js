// Kapitelachse der Präsenz-Auswertungen (Figuren, Schauplätze): der ganze Kapitelbaum
// in Lesereihenfolge, auch Kapitel ohne Auftritt und ausgeschlossene. Eine Lücke ist nur
// dann eine, wenn das Kapitel ohne Auftritt als Spalte dasteht.
import { isChapterItem } from './tree/chapter-items.js';

// Noch ungeschriebenes Kapitel: jeder eigene Abschnitt hat bekannt 0 Zeichen (oder es
// gibt keinen, z.B. ein Oberkapitel nur mit Unterkapiteln). Fehlt der Umfang noch
// (Statistik lädt nach), gilt das Kapitel als geschrieben.
export function chapterIsEmpty(item, tokEsts) {
  return (item?.pages || []).every(p => tokEsts?.[p.id]?.chars === 0);
}

/** Achse [{ value: chapter_id, label, num, empty }]. `card` trägt den Memo-Speicher
 *  (`...memoMethods`); stabil, solange Baum, Kapitelnamen und Umfang gleich bleiben. */
export function kapitelAchse(card) {
  const root = window.__app;
  const tree = Alpine.store('nav').tree;
  return card._memo('presenceAxis', [tree, root._treeRev, root._chapterLabelMap, root.tokEsts], () =>
    (tree || []).filter(i => isChapterItem(i))
      .map(c => ({ value: c.id, label: root._kapitelLabel(c.id), num: root._kapitelNummer(c.id),
        empty: chapterIsEmpty(c, root.tokEsts) })));
}
