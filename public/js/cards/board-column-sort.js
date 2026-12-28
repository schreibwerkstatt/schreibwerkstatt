// Reihenfolge der Karten in einer Board-Spalte — geteilt von Ideen-Board und
// Recherche-Status-Board (DESIGN.md „Spalten-Sortierung").
//
// Jede Spalte waehlt fuer sich (`columnSort`, Map Spalte → `{ by, dir }`, im
// Filter-Scope der Karte). Ohne Eintrag gilt die urspruengliche Position
// (`manual`): die per Drag gesetzte, in der DB gespeicherte `sort_order`.
//
// Pur und ohne Importe: `cellOrderAfterDrop` laeuft auch auf dem Server
// (db/research-order.js via lib/esm-bridge.js).

export const SORT_MANUAL = 'manual';

/** Sortierung einer Spalte; ohne gueltigen Eintrag die manuelle Position. */
export function columnSortOf(columnSort, col, keys) {
  const e = columnSort?.[col];
  if (!e || !keys.includes(e.by)) return { by: SORT_MANUAL, dir: 'asc' };
  return { by: e.by, dir: e.dir === 'desc' ? 'desc' : 'asc' };
}

/**
 * Klick auf ein Sortier-Kriterium einer Spalte: dasselbe Kriterium noch einmal
 * kehrt die Richtung um, ein anderes beginnt aufsteigend. `null` als Kriterium
 * setzt die Spalte auf ihre urspruengliche Position zurueck — der Eintrag wird
 * entfernt, damit „nie umsortiert" und „zurueckgesetzt" derselbe Zustand sind.
 * Liefert immer eine NEUE Map (Memos vergleichen per Identitaet, und die
 * Scope-Defaults sind ein geteiltes Objekt).
 */
export function nextColumnSort(columnSort, col, by, keys) {
  const next = { ...(columnSort || {}) };
  if (!keys.includes(by)) { delete next[col]; return next; }
  const cur = columnSortOf(columnSort, col, keys);
  next[col] = { by, dir: cur.by === by && cur.dir === 'asc' ? 'desc' : 'asc' };
  return next;
}

/**
 * Neue manuelle Reihenfolge einer Zelle nach einem Drop.
 *
 * `cellIds` ist der GANZE Zellbestand in manueller Reihenfolge — auch die
 * Eintraege, die ein Filter gerade ausblendet. `domIds` ist, was die Zelle nach
 * dem Drop zeigt. Ein Drag verschiebt genau eine Karte; die anderen behalten
 * ihre relative Lage. Darum wird die gezogene Karte nur vor ihren sichtbaren
 * Nachfolger gesetzt (ohne Nachfolger hinter ihren Vorgaenger, sonst ans Ende) —
 * ein ausgeblendeter Eintrag wandert so nie mit und verliert seinen Platz nicht.
 */
export function cellOrderAfterDrop(cellIds, domIds, draggedId) {
  const rest = (cellIds || []).filter(id => id !== draggedId);
  const at = (domIds || []).indexOf(draggedId);
  if (at < 0) return rest;
  const next = domIds[at + 1];
  const prev = domIds[at - 1];
  let pos = next != null ? rest.indexOf(next) : -1;
  if (pos < 0) {
    const p = prev != null ? rest.indexOf(prev) : -1;
    pos = p >= 0 ? p + 1 : (next != null ? 0 : rest.length);
  }
  rest.splice(pos, 0, draggedId);
  return rest;
}

/** Karten-Methoden zum Fragment board-col-sort.html. Die Karte haelt
 *  `columnSort: {}`; `keys` sind ihre Kriterien (Labels: `boardSort.<key>`). */
export function columnSortMethods(keys) {
  return {
    colSort(col) { return columnSortOf(this.columnSort, col, keys); },
    isColumnManual(col) { return this.colSort(col).by === SORT_MANUAL; },
    setColumnSort(col, by) { this.columnSort = nextColumnSort(this.columnSort, col, by, keys); },
    resetColumnSort(col) { this.columnSort = nextColumnSort(this.columnSort, col, null, keys); },
    sortDirIcon(col) { return this.colSort(col).dir === 'desc' ? '/icons.svg#arrow-down' : '/icons.svg#arrow-up'; },
    sortKeys() { return keys; },
    sortKeyLabel(k) { return window.__app.t(`boardSort.${k}`); },
    sortKeyTip(col, k) {
      const app = window.__app;
      const cur = this.colSort(col);
      if (cur.by !== k) return app.t('boardSort.by', { key: this.sortKeyLabel(k) });
      return app.t(cur.dir === 'desc' ? 'boardSort.desc' : 'boardSort.asc', { key: this.sortKeyLabel(k) });
    },
  };
}
