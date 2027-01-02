// Drop einer offenen Idee aus Ideen-Board oder Ideen-Leiste auf einen Eintrag im
// Inhaltsverzeichnis des Seitenbaums. Gespreadet in ideenBoardActions
// (actions.js) und ideenDndMethods (ideen-dnd.js); `this` = die Karten-Instanz.
//
// Das Board zeigt nur belegte Bahnen; ein Kapitel oder Abschnitt ohne Ideen
// ist dort kein Ziel. Der Seitenbaum fuehrt dagegen jeden Anker. Sortable kennt
// den Baum nicht — darum wird waehrend des Drags der Baumeintrag unter dem Zeiger
// gemerkt und markiert. Der Fallback-Klon hat `pointer-events: none`,
// `elementFromPoint` trifft also, was darunter liegt.

// So lange steht der Zeiger auf einem zugeklappten Kapitel, bis es aufklappt.
const SPRING_OPEN_MS = 600;

export const ideenBoardTreeDrop = {
  _trackTreeDrop() {
    this._stopTreeDrop();
    document.body.classList.add('ideen-tree-drop-active');
    const ctrl = new AbortController();
    let point = null;
    const mark = () => { if (point) this._markTreeDrop(document.elementFromPoint(point.x, point.y)); };
    const onMove = (e) => {
      const p = e.touches?.[0] || e;
      point = { x: p.clientX, y: p.clientY };
      mark();
    };
    const opts = { passive: true, signal: ctrl.signal };
    document.addEventListener('pointermove', onMove, opts);
    document.addEventListener('touchmove', onMove, opts);
    // Am Rand scrollt der Baum unter dem ruhenden Zeiger weg.
    document.addEventListener('scroll', mark, { ...opts, capture: true });
    this._treeDropOff = (remark) => { if (remark) mark(); ctrl.abort(); };
  },

  _markTreeDrop(under) {
    const el = under?.closest('.page-tree [data-tree-kind="chapter"], .page-tree [data-tree-kind="page"]') || null;
    if (el === this._treeDropEl) return;
    clearTimeout(this._treeDropSpring);
    this._treeDropEl?.classList.remove('tree-drop-target');
    this._treeDropEl = el;
    const key = el?.dataset?.treeKey || '';
    const id = parseInt(key.slice(1), 10);
    this._treeDropLane = el && id ? `${key[0] === 'c' ? 'chapter' : 'page'}:${id}` : '';
    document.body.classList.toggle('ideen-tree-drop-over', !!el);
    el?.classList.add('tree-drop-target');
    if (el?.getAttribute('aria-expanded') === 'false') {
      const app = window.__app;
      this._treeDropSpring = setTimeout(() => app.setChapterOpen(app._findTreeChapter(id), true), SPRING_OPEN_MS);
    }
  },

  // Beim Loslassen: Ziel unter dem Zeiger (`chapter:<id>`/`page:<id>`) oder ''.
  _endTreeDrop() {
    this._treeDropOff?.(true);
    const lane = this._treeDropLane;
    this._stopTreeDrop();
    return lane;
  },

  _stopTreeDrop() {
    this._treeDropOff?.();
    this._treeDropOff = null;
    clearTimeout(this._treeDropSpring);
    document.body.classList.remove('ideen-tree-drop-active', 'ideen-tree-drop-over');
    this._treeDropEl?.classList.remove('tree-drop-target');
    this._treeDropEl = null;
    this._treeDropLane = '';
  },
};
