// «Nach Kapitel gruppieren» der Katalog-Listen (Szenen, Kontinuität, Musik,
// Buchfakten) — eine Regel für alle, die Karte liefert nur ihre Daten.
//
// Ein Eintrag steht unter genau einem Kapitel oder unter «Mehrere Kapitel»: ihn
// unter jedem seiner Kapitel zu wiederholen, verfälschte die Zähler, ihn still
// unter das erste zu stellen, verschwiege die übrigen. Reihenfolge der Gruppen:
// Kapitel in Buchfolge, dann «Mehrere Kapitel», dann «Ohne Kapitel». Innerhalb
// einer Gruppe bleibt die Reihenfolge der hereingereichten Liste.
//
// Die Liste bleibt flach (list-window.js rendert sie schrittweise); der Kopf hängt
// am ersten Eintrag seiner Gruppe. Markup: partials/chapter-group-head.html,
// Schalter: `groupByChapterItem` im Ansichts-Menü (view-menu.js).
//
// Framework-frei (kein Alpine, kein window), damit Unit-Tests es direkt laden.

const UNKNOWN_IDX = 9999;

/** Kapitel-Zuordnung eines Eintrags. `ids`: seine Kapitel-IDs; `labelOf(id)` leer
 *  = Kapitel gibt es nicht mehr; `name`/`nameIdx`: nur der Name liegt vor. */
export function chapterRef(ids, { labelOf, idxOf, name = '', nameIdx = UNKNOWN_IDX }) {
  const known = new Map();
  for (const id of ids || []) {
    if (id == null || known.has(String(id))) continue;
    const label = labelOf(id);
    if (label) known.set(String(id), { id, label });
  }
  if (known.size > 1) return { key: 'mehrere', kind: 'mehrere', chapterId: null, name: '', label: '', rank: 1, idx: 0 };
  if (known.size === 1) {
    const { id, label } = known.values().next().value;
    return { key: 'c' + id, kind: 'kapitel', chapterId: id, name, label, rank: 0, idx: idxOf(id) };
  }
  if (name) return { key: 'n' + name, kind: 'kapitel', chapterId: null, name, label: name, rank: 0, idx: nameIdx };
  return { key: 'ohne', kind: 'ohne', chapterId: null, name: '', label: '', rank: 2, idx: 0 };
}

/** → `{ list, groups, heads }`: die Einträge gruppenweise hintereinander, die
 *  Gruppen (`{ ...ref, items, total }`) und je erstem Eintrag sein Kopf
 *  (Map `keyOf(eintrag)` → Gruppe). `ranked`: `items` steht nach Treffergüte
 *  (search-rank.js) — dann führt die Gruppe mit dem besten Treffer. */
export function groupByChapter(items, refOf, keyOf = (x) => x.id, { ranked = false } = {}) {
  const byKey = new Map();
  for (const item of items || []) {
    const ref = refOf(item);
    let g = byKey.get(ref.key);
    if (!g) byKey.set(ref.key, g = { ...ref, items: [], total: 0 });
    g.items.push(item);
    g.total++;
  }
  const groups = [...byKey.values()];
  if (!ranked) groups.sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));
  return {
    list: groups.flatMap(g => g.items),
    groups,
    heads: new Map(groups.map(g => [keyOf(g.items[0]), g])),
  };
}

/** Dieselbe Form ohne Gruppierung: flache Liste, keine Köpfe. */
export function ungrouped(items) {
  return { list: items || [], groups: [], heads: new Map() };
}

/** Gruppe → Titel, auch für die beiden Sammelgruppen. */
export function chapterGroupLabel(group, t) {
  return group.kind === 'kapitel' ? group.label : t('chapterGroups.' + group.kind);
}

/** Eintrag fürs Ansichts-Menü. `base` = Grundansicht der Karte, `tip` optional. */
export function groupByChapterItem({ on, toggle, base = false, tip = null }, t) {
  return { kind: 'toggle', key: 'groupByChapter', base, on: !!on, toggle, tip, label: t('chapterGroups.toggle') };
}
