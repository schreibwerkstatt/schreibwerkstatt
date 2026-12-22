// Bearbeitungsstand an den Bahnen des Ideen-Boards (docs/bearbeitungsstand.md).
// Der Stand selbst kommt aus der Root (tree/edit-status.js) — hier nur die
// Abbildung auf Bahnen: Abschnitts-Bahn = Stand des Abschnitts, Kapitel-Bahn =
// schwaechste Stufe darunter.
//
// `laneFinalConflict`: eine Bahn auf der Fertig-Stufe mit offenen Pendenzen ist
// ein Widerspruch — entweder ist die Pendenz eingeloest oder der Abschnitt ist
// nicht fertig. Genau das soll im Board auffallen.

import { IDEE_OPEN_STATUSES } from '../ideen-shared.js';

export const ideenBoardEditStatus = {
  // Stand einer Bahn. Kapitel per Id-Map statt Suche im Baum: Raster fragt je
  // Bahn mehrfach pro Render (Klasse, Tooltip, Widerspruch).
  _laneEntry(lane) {
    const app = window.__app;
    if (!app || !lane) return null;
    if (lane.kind === 'page') return app.pageEditStatus(lane.id);
    if (lane.kind === 'chapter') {
      const tree = Alpine.store('nav').tree || [];
      const byId = this._memo('chapterItems', [tree, window.__app._treeRev],
        () => new Map(tree.filter(i => i.type === 'chapter').map(i => [i.id, i])));
      const item = byId.get(lane.id);
      return item ? app.chapterEditStatus(item) : null;
    }
    return null;
  },

  laneEditStatusClass(lane) {
    const e = this._laneEntry(lane);
    return 'edit-status-meter ' + window.__app.editStatusClass(e);
  },

  laneEditStatusTip(lane) {
    const e = this._laneEntry(lane);
    return e?.status ? window.__app.editStatusTipLine(e) : '';
  },

  laneFinalConflict(lane) {
    const chain = Alpine.store('badges').editStatusChain || [];
    const e = this._laneEntry(lane.lane);
    if (!chain.length || e?.status !== chain[chain.length - 1]) return 0;
    return IDEE_OPEN_STATUSES.reduce((n, st) => n + (lane.columns?.[st]?.length || 0) + (lane.hidden?.[st] || 0), 0);
  },
};
