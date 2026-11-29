import { foldText } from '../../shared/offline-search.js';

// Sidebar-Suche im Seitenbaum: filtert `nav.tree` auf Treffer (Abschnitts- und
// Kapitelnamen) und liefert Kopien, alle aufgeklappt. Konsument:
// app.js#filteredTree. `this` = die Alpine-Komponente.
//
// Gross-/Kleinschreibung, Akzente und ß zaehlen nicht: «zurich» findet
// «Zürich», «strasse» findet «Straße».

// Memo ausserhalb von Alpine: in den reaktiven Root geschrieben, weckte das
// Nachtragen im Getter alle Effekte, die `filteredTree` lesen, ein zweites
// Mal. Genau eine Root-Instanz, darum reicht Modul-State (wie edit-status.js).
let _memo = null;

export function searchFold(s) {
  return foldText(s).replace(/ß/g, 'ss');
}

export const treeSearchMethods = {
  _searchTree(tree) {
    const q = searchFold(this.pageSearch);
    // Memo: filteredTree wird pro Render mehrfach gelesen. Ref-Vergleich
    // `tree` + identische Query → Cache-Hit. `_treeRev` faengt In-Place-
    // Aenderungen ab, die `tree` stehen lassen (tree/build.js#_bumpTreeRev) —
    // und macht den Getter reaktiv darauf.
    const rev = this._treeRev;
    if (_memo && _memo.tree === tree && _memo.q === q && _memo.rev === rev) return _memo.val;
    const hit = (s) => !!s && searchFold(s).includes(q);
    // Erste Pass: Kapitel mit matchenden Seiten finden.
    const matched = new Map(); // chapter-id -> filtered-pages[]
    // Tiefe des juengsten Kapitels, dessen NAME traf: dessen ganzer Unterbaum
    // gehoert zum Ergebnis. nav.tree ist depth-first (tree/load.js), der
    // Unterbaum sind also die direkt folgenden Items mit groesserer Tiefe.
    let nameHitDepth = null;
    for (const item of tree) {
      if (item.solo) {
        nameHitDepth = null;
        if (hit(item.name) || hit(item.pages[0]?.name)) matched.set(item.id, item.pages);
        continue;
      }
      const depth = item.depth || 1;
      if (nameHitDepth != null && depth > nameHitDepth) {
        matched.set(item.id, item.pages);
        continue;
      }
      nameHitDepth = null;
      // Trifft der Kapitelname, gehoert das ganze Kapitel zum Ergebnis (alle
      // Seiten und Unterkapitel, auch ein leeres Kapitel mit seinem Kopf) —
      // „Teil 2" soll den Teil finden, nicht nur Seiten, die zufaellig so heissen.
      if (hit(item.name)) {
        matched.set(item.id, item.pages);
        nameHitDepth = depth;
        continue;
      }
      const pages = item.pages.filter(p => hit(p.name));
      if (pages.length) matched.set(item.id, pages);
    }
    // Zweite Pass: Vorfahren matchender Kapitel auch aufnehmen (mit leerem
    // Page-Filter), damit nested-Subchapter-Treffer ihren Eltern-Header zeigen.
    const itemById = new Map(tree.map(it => [it.id, it]));
    const addAncestors = (id) => {
      const it = itemById.get(id);
      if (!it?.parent_id) return;
      if (!matched.has(it.parent_id)) matched.set(it.parent_id, []);
      addAncestors(it.parent_id);
    };
    for (const id of [...matched.keys()]) addAncestors(id);
    const val = tree
      .filter(item => matched.has(item.id))
      .map(item => ({ ...item, pages: matched.get(item.id), open: true }));
    _memo = { tree, q, rev, val };
    return val;
  },
};
