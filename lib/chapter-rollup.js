'use strict';
// Kapitel-Zeilen einer buchweiten Auswertung als Baum: eine Zeile je Kapitel,
// das in seinem Teilbaum Daten hat, in Lesereihenfolge (`chapters.position`,
// Depth-First), mit Tiefe und Elternzeile. Ein Oberkapitel deckt seinen
// Teilbaum: seine Zeile verdichtet die eigenen Abschnitte UND die aller
// Unterkapitel — auch wenn es selbst keinen Abschnitt trägt (Jahr → Monate).
//
// Pure, ohne DB: die Konsumenten (lib/stil-heatmap.js, lib/fehler-heatmap.js)
// verdichten selbst, hier entsteht nur die Struktur.

/**
 * @param chapters [{ chapter_id, chapter_name, parent_chapter_id, position }]
 *                 alle Kapitel des Buchs; leer/fehlend = flach (jeder Schlüssel
 *                 aus `dataKeys` eine Zeile der Tiefe 1, Reihenfolge wie übergeben).
 * @param dataKeys Kapitel-IDs (als String), die selbst Daten tragen, in der
 *                 Reihenfolge, in der der Aufrufer sie kennt.
 * @returns [{ key, chapter_id, name, depth, parent_key, has_children, keys }]
 *          `keys` = Daten-Schlüssel des Teilbaums (inkl. eigenem), in Lesereihenfolge.
 */
function buildChapterRollup(chapters, dataKeys) {
  const own = new Set(dataKeys.map(String));
  const list = Array.isArray(chapters) ? chapters : [];
  if (!list.length) {
    return dataKeys.map(k => ({
      key: String(k), chapter_id: Number(k), name: null, depth: 1,
      parent_key: null, has_children: false, keys: [String(k)],
    }));
  }

  const byId = new Map(list.map(c => [String(c.chapter_id), c]));
  const children = new Map();
  const roots = [];
  const sorted = [...list].sort((a, b) => {
    const ap = a.position ?? Infinity, bp = b.position ?? Infinity;
    return ap !== bp ? ap - bp : a.chapter_id - b.chapter_id;
  });
  for (const c of sorted) {
    const parent = c.parent_chapter_id != null ? String(c.parent_chapter_id) : null;
    if (parent && byId.has(parent) && parent !== String(c.chapter_id)) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(c);
    } else {
      roots.push(c);
    }
  }

  const out = [];
  const seen = new Set();
  // Liefert die Daten-Schlüssel des Teilbaums; hängt Zeilen nur an, wenn er Daten hat.
  const walk = (c, depth, parentKey) => {
    const key = String(c.chapter_id);
    if (seen.has(key)) return [];
    seen.add(key);
    const row = {
      key, chapter_id: c.chapter_id, name: c.chapter_name || null, depth,
      parent_key: parentKey, has_children: false, keys: [],
    };
    const idx = out.length;
    out.push(row);
    const keys = own.has(key) ? [key] : [];
    for (const child of children.get(key) || []) {
      const before = out.length;
      const childKeys = walk(child, depth + 1, key);
      if (childKeys.length) row.has_children = true;
      else out.length = before;
      keys.push(...childKeys);
    }
    row.keys = keys;
    if (!keys.length) out.length = idx;
    return keys;
  };
  for (const r of roots) walk(r, 1, null);

  // Datenschlüssel ohne Kapitelzeile (nicht in `chapters`) hängen hinten an.
  const covered = new Set(out.flatMap(r => (r.parent_key == null ? r.keys : [])));
  for (const k of dataKeys.map(String)) {
    if (covered.has(k)) continue;
    out.push({ key: k, chapter_id: Number(k), name: null, depth: 1, parent_key: null, has_children: false, keys: [k] });
  }
  return out;
}

module.exports = { buildChapterRollup };
