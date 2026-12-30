// Ideen-Tile: Snapshot des Ideen-Boards — offene Pendenzen (Zahl), Verteilung auf
// die Stufen, Buch-Ideen ohne Ort und Ideen mit planerischer Verknüpfung.
// Datenquelle: /ideen/board?book_id → { statuses, stages, ideen } (user-privat:
// nur die eigenen Ideen). Rein abgeleitet, kein KI-Job. Reader ohne Editor-Recht
// bekommen den Teil als `forbidden` → overviewIdeen=null → Tile via x-if aus (siehe load.js).
import { IDEE_STATUSES, ideeStatus, isOpenIdee } from '../book/ideen-shared.js';
import { stageSegments } from '../cards/stacked-bar.js';

// Pure Aggregation (testbar ohne Alpine).
export function ideenTileStats(ideen) {
  const by = Object.fromEntries(IDEE_STATUSES.map(s => [s, 0]));
  let open = 0, ohneOrt = 0, verknuepft = 0;
  for (const i of ideen || []) {
    by[ideeStatus(i)]++;
    if (!isOpenIdee(i)) continue;
    open++;
    if (i.page_id == null && i.chapter_id == null) ohneOrt++;
    if ((i.links || []).length) verknuepft++;
  }
  return { total: (ideen || []).length, open, by, ohneOrt, verknuepft };
}

export const ideenMethods = {
  overviewHasIdeen() {
    return Array.isArray(this.overviewIdeen) && this.overviewIdeen.length > 0;
  },
  overviewIdeenStats() {
    const list = this.overviewIdeen;
    return this._memo('ideenStats', [list], () => ideenTileStats(list));
  },
  overviewIdeenSegments() {
    return stageSegments(this.overviewIdeenStats().by, IDEE_STATUSES, 'ideen.status.', window.__app.t);
  },
};
