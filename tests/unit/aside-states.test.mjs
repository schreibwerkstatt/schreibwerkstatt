// Arbeitsflächen neben dem Notebook-Editor: alle erreichbaren Zustände der Leiste
// (zwei Hälften, Ablage, Fensterbreite, «kurz gross»), durchgespielt mit dem echten
// Code. Jede Aktion aus jedem Zustand muss die Regeln aus docs/notebook-editor.md
// «Zwei Leisten übereinander» einhalten. Einzelfälle: aside-pair.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';

const queries = new Map();
const data = new Map();
globalThis.sessionStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, String(v)); } };
globalThis.window = globalThis;
globalThis.matchMedia = (q) => {
  if (!queries.has(q)) queries.set(q, { matches: true, on: [], addEventListener(_, fn) { this.on.push(fn); } });
  return queries.get(q);
};
globalThis.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({ style: {} }), activeElement: null };
globalThis.requestAnimationFrame = (fn) => fn();
const shell = { boardChats: {}, asidePairFits: true, ablageColumnFits: true };
const nav = { selectedBookId: 1, pages: [] };
globalThis.Alpine = { store: (name) => ({ shell, nav }[name]) };

const { asideMethods } = await import('../../public/js/app/app-view/aside.js');
const { ASIDE_PAIR_MQ, ABLAGE_COLUMN_MQ, mirrorLayoutMq, layoutFits } = await import('../../public/js/app/layout-mq.js');
layoutFits('asidePairFits'); layoutFits('ablageColumnFits');
const { rootGetterDescriptors } = await import('../../public/js/app/app-root-getters.js');
const { ablagePanelMethods } = await import('../../public/js/ablage/ablage-panel.js');
const { rememberPageView } = await import('../../public/js/app/page-view-memory.js');

const SLOTS = ['chat', 'ideen', 'reference', 'kontinuitaet', 'peek'];
const FIELDS = ['asideSlot', 'asideSecond', 'ablagePanelOpen', 'ablageOnTop', 'asideZoom'];
const GETTERS = ['editorAsideOpen', 'editorColumnOpen', 'kapitelAsideOpen', 'asideBehindAblage', 'asideTop'];
const REMEMBERED = 3; // Abschnitt, dessen gemerkter Stand Referenz + Chat zeigt

function setWidth(w) {
  shell.asidePairFits = queries.get(ASIDE_PAIR_MQ).matches = w >= 1280;
  shell.ablageColumnFits = queries.get(ABLAGE_COLUMN_MQ).matches = w >= 1080;
}
const width = () => (shell.asidePairFits ? 1400 : shell.ablageColumnFits ? 1100 : 900);

function root(state) {
  const r = {
    ...asideMethods, ...ablagePanelMethods, asideRecent: [], showEditorCard: true, ideenScope: 'page',
    currentPage: { id: 1 }, lektoratFindings: [], $store: { shell, nav },
    canReview: () => true, canOpenPageAside: () => true, _ensurePartial: async () => true, t: (k) => k,
    closeStaleDrawer() {}, focusPageAside() {}, returnFromAside() {}, _focusMainPane() {},
  };
  for (const k of GETTERS) Object.defineProperty(r, k, rootGetterDescriptors[k]);
  FIELDS.forEach((k, i) => { r[k] = state[i]; });
  for (const q of queries.values()) q.on = [];
  setWidth(state[5]);
  mirrorLayoutMq(shell, { onChange: (f) => r._onLayoutMq(f) });
  return r;
}
const stateOf = (r) => [...FIELDS.map(k => r[k] ?? null), width()];
// Oben, unten; im schmalen Fenster steht eine Leiste allein unter dem Text, die Ablage hängt.
const shownIn = (r) => (shell.asidePairFits || r.ablageDock() === 'notebook'
  ? [r.asideAt('top'), r.asideAt('bottom')]
  : [r.asideSlot, r.asideSecond]);

// Aktionen: Name → (Wurzel, Sichtbares vorher); `false` = hier nicht möglich.
function actions() {
  const list = {};
  for (const slot of SLOTS) {
    list[`öffnen ${slot}`] = (r, now) => !now.includes(slot) && (r._asideFromBehindAblage(slot) || r._openAside(slot));
    list[`schliessen ${slot}`] = (r, now) => now.includes(slot) && (r.closeAside(slot), true);
  }
  // Nur Einträge, die das Menü im Kopf wirklich zeigt.
  for (const here of [...SLOTS, 'ablage']) {
    const entry = (r, now, want) => now.includes(here) && r.asideMenuShown(here) && r.asideMenu(here).find(want);
    list[`verschieben ${here}`] = (r, now) => !!entry(r, now, i => i.key === 'move') && (r.swapAsides(), true);
    for (const slot of [...SLOTS, 'ablage']) for (const area of ['top', 'bottom', 'add']) {
      list[`menü ${slot} ${area} an ${here}`] = async (r, now) =>
        !!entry(r, now, i => i.slot === slot && i.area === area) && (await r.placeAside(slot, area), true);
    }
  }
  list.ablage = async (r) => { await r.toggleAblageAnywhere(); };
  list.gross = (r) => r.editorColumnOpen && r.toggleAsideZoomForTest();
  for (const w of [1400, 1100, 900]) {
    list[`breite ${w}`] = (r) => {
      if (width() === w) return false;
      const pair = shell.asidePairFits;
      setWidth(w);
      if (pair !== shell.asidePairFits) queries.get(ASIDE_PAIR_MQ).on.forEach(fn => fn());
      return true;
    };
  }
  const follow = (r, plan) => r._followAsides(plan, plan.show);
  list['abschnitt 2'] = (r) => follow(r, r._asidePlan({ id: 2 }, false));
  list[`abschnitt ${REMEMBERED}`] = (r) => follow(r, r._asidePlan({ id: REMEMBERED }, true));
  return list;
}

// Was nach `name` nicht stimmt.
function broken(name, r, before, hadColumn) {
  const [verb, what, area] = name.split(' ');
  const now = shownIn(r);
  const was = before.filter(Boolean);
  const is = now.filter(Boolean);
  const out = [];
  const check = (ok, text) => { if (!ok) out.push(text); };
  check(!r.asideSlot || r.asideSlot !== r.asideSecond, 'dieselbe Leiste zweimal');
  check(r.asideSlot || !r.asideSecond, 'zweite Leiste ohne erste');
  check(!now[1] || (now[0] && now[0] !== now[1]), 'unten belegt, oben leer oder gleich');
  check(shell.asidePairFits || !r.asideSecond, 'zwei Leisten im schmalen Fenster');
  check([r.asideSlot, r.asideSecond].every(s => !s || is.includes(s) || s === r.asideBehindAblage), 'offen, aber weder sichtbar noch hinter der Ablage');
  if (verb !== 'breite') check(hadColumn || !r.editorColumnOpen || !r.asideZoom, 'neue Spalte beginnt gross');
  if (verb === 'öffnen') {
    check(now[0] === what, 'neu geöffnet, aber nicht oben');
    check(!shell.asidePairFits || !was.length || is.length === 2, 'Platz für zwei, aber die andere ging zu');
  }
  if (verb === 'schliessen') {
    check(!is.includes(what), 'geschlossen, aber noch da');
    check(was.every(s => s === what || is.includes(s)), 'Schliessen trifft auch die andere');
  }
  if (verb === 'menü' && shell.asidePairFits) {
    check(now[area === 'bottom' ? 1 : 0] === what, 'gewählt, aber nicht in dieser Hälfte');
    const other = before[area === 'bottom' || area === 'add' ? 0 : 1];
    check(!other || is.includes(other), 'die andere Hälfte ist weg');
  }
  if (verb === 'verschieben') check(now[0] === before[1] && now[1] === before[0], 'nicht getauscht');
  if (verb === 'ablage') check(!was.includes('chat') || is.includes('chat'), 'Ablage verdeckt den Chat');
  if (verb === 'breite') {
    const asides = was.filter(s => s !== 'ablage');
    check(!asides.length || asides.some(s => is.includes(s)), 'Fenster verkleinert: die sichtbare Leiste ging zu');
  }
  return out;
}

test('Jede Aktion aus jedem erreichbaren Zustand hält die Regeln der Leiste ein', async () => {
  data.clear();
  rememberPageView(Object.assign(root([null, null, false, false, false, 1400]), { currentPage: { id: REMEMBERED }, originalHtml: '<p>x</p>', asideSlot: 'reference', asideSecond: 'chat' }));
  const start = [null, null, false, false, false, 1400];
  const paths = new Map([[JSON.stringify(start), []]]);
  const queue = [start];
  const all = actions();
  const faults = new Map();
  let steps = 0;
  while (queue.length) {
    const state = queue.shift();
    const path = paths.get(JSON.stringify(state));
    for (const [name, act] of Object.entries(all)) {
      const r = root(state);
      r.toggleAsideZoomForTest = () => { r.asideZoom = !r.asideZoom; return true; };
      const before = shownIn(r);
      const hadColumn = r.editorColumnOpen;
      if (await act(r, before) === false) continue;
      steps++;
      const way = [...path, name];
      for (const f of broken(name, r, before, hadColumn)) if (!faults.has(f)) faults.set(f, way.join(' → '));
      const key = JSON.stringify(stateOf(r));
      if (!paths.has(key)) { paths.set(key, way); queue.push(stateOf(r)); }
    }
  }
  assert.deepEqual([...faults].map(([f, way]) => `${f}: ${way}`), []);
  // Schrumpft der Suchraum, prüft der Rundgang nichts mehr.
  assert.ok(paths.size > 250 && steps > 4000, `${paths.size} Zustände, ${steps} Schritte`);
});

// ── Übrige Ansichten und Seitenbaum (app/window-layout.js) ──────────────────

const { asideLayout, treeMode } = await import('../../public/js/app/window-layout.js');
const FITS = {
  breit: { pairFits: true, ablageColumnFits: true, besideFits: true },
  niedrig: { pairFits: false, ablageColumnFits: false, besideFits: true },
  mittel: { pairFits: false, ablageColumnFits: true, besideFits: false },
  schmal: { pairFits: false, ablageColumnFits: false, besideFits: false },
};

test('Boards und Kapitelbewertung: eine Spalte, nur mit offener Leiste halbierbar, Ablage sonst oben rechts', () => {
  const ablage = { ablageOpen: true, ablageShown: true, ablageOnTop: false };
  for (const view of ['plot', 'ideen', 'recherche', 'kapitel']) {
    const open = view === 'kapitel' ? { slot: 'ideen-chapter', ablageOnTop: true } : { chatOpen: true };
    for (const [name, fit] of Object.entries(FITS)) {
      const at = (x) => asideLayout({ view, slot: null, second: null, ...fit, ...x });
      const beside = ['breit', 'niedrig'].includes(name) ? view : null;
      assert.deepEqual([at({}).beside, at({}).stacked, at({}).ablage], [null, null, null], `${view} ${name}: nichts offen`);
      assert.equal(at(open).beside, beside, `${view} ${name}: Leiste daneben`);
      assert.equal(at(open).stacked, null);
      assert.deepEqual([at(ablage).ablage, at(ablage).beside], ['top', null], `${view} ${name}: Ablage allein bekommt keine Spalte`);
      const both = at({ ...ablage, ...open });
      assert.deepEqual([both.ablage, both.stacked, both.beside, both.top],
        name === 'breit' ? [view, view, view, 'ablage'] : ['top', null, beside, 'ablage'], `${view} ${name}: beides`);
    }
  }
  const other = asideLayout({ view: null, slot: null, second: null, chatOpen: true, ...ablage, ...FITS.breit });
  assert.deepEqual([other.ablage, other.beside, other.stacked], ['top', null, null], 'Karte ohne Leiste');
});

test('Seitenbaum: Platz geht vor Wahl, ohne Buch gibt es ihn nicht', () => {
  const at = (x) => treeMode({ has: true, narrow: false, bookEditor: false, away: false, hidden: false, ...x });
  assert.equal(at({}), 'column');
  assert.equal(at({ hidden: true }), 'hidden');
  for (const why of ['narrow', 'bookEditor', 'away']) {
    for (const hidden of [false, true]) assert.equal(at({ [why]: true, hidden }), 'drawer', `${why}, ausgeblendet: ${hidden}`);
    assert.equal(at({ [why]: true, has: false }), 'none');
  }
  const solo = asideLayout({ view: 'notebook', slot: null, second: null, ablageOpen: true, ablageShown: true, ...FITS.mittel });
  assert.deepEqual([solo.solo, solo.treeAway, solo.beside], [true, true, 'notebook']);
});

test('Seitenbaum weicht für die Befundliste nur, wenn eine Spalte daneben steht und es ihm an Platz fehlt', () => {
  const base = { view: 'notebook', slot: 'chat', second: 'ideen', findings: true, findingsNeedTree: true, ...FITS.breit };
  const away = (x) => asideLayout({ ...base, ...x }).treeAway;
  assert.equal(away({}), true);
  assert.equal(away({ slot: null, second: null, ablageOpen: true, ablageShown: true }), true, 'auch neben der Ablage');
  assert.equal(away({ findings: false }), false, 'Prüfmodus zu');
  assert.equal(away({ findingsNeedTree: false }), false, 'Platz reicht oder reichte auch ohne Baum nicht');
  assert.equal(away({ slot: null, second: null }), false, 'keine Leiste');
  assert.equal(away({ view: 'plot', chatOpen: true }), false, 'andere Ansicht');
  assert.equal(away(FITS.mittel), false, 'Leiste steht unter dem Text');
});

// ── Bewegung (app/layout-move.js) ───────────────────────────────────────────

test('Jeder Wechsel der Spalte läuft als Bewegung, auch die Ablage im Fenster unter 1280 px', async (t) => {
  const { moveLayout } = await import('../../public/js/app/layout-move.js');
  const { ASIDE_BESIDE_MQ, NARROW_LAYOUT_MQ } = await import('../../public/js/app/layout-mq.js');
  const { findingsTuckMethods } = await import('../../public/js/editor/lektorat-tuck.js');
  for (const f of ['asideBeside', 'narrowLayout']) layoutFits(f);
  const had = globalThis.document;
  const hadMatch = globalThis.matchMedia;
  let measured = 0; // die Bewegung misst vorher, ein Sprung nicht
  globalThis.document = { ...had, documentElement: { animate() {} }, getElementById: () => null,
    querySelectorAll: (sel) => { if (sel.includes('--beside')) measured++; return []; } };
  globalThis.matchMedia = (q) => (q.includes('reduced-motion') ? { matches: false } : hadMatch(q));
  t.after(() => { globalThis.document = had; globalThis.matchMedia = hadMatch; });
  const moves = async (fn) => { measured = 0; fn(); const moved = measured > 0; for (let i = 0; i < 8; i++) await null; return moved; };
  const at = (w) => { setWidth(w); queries.get(ASIDE_BESIDE_MQ).matches = w >= 1280; queries.get(NARROW_LAYOUT_MQ).matches = w < 960; };
  at(1100);
  assert.equal(await moves(() => moveLayout(() => {})), true, 'Ablage allein neben dem Text');
  at(1000);
  assert.equal(await moves(() => moveLayout(() => {})), false, 'keine Spalte möglich');
  at(1400);
  const r = Object.assign(root(['chat', null, false, false, false, 1400]), findingsTuckMethods, { findingsTucked: true });
  assert.equal(await moves(() => r.showTuckedFindings()), true, 'zurückgetretene Befunde holen');
  assert.equal(r.asideSlot, null);
});

// ── Operationen in jeder Ansicht mit Spalte (app/aside-change.js) ───────────

test('Kurz gross, Tauschen und Spalte schliessen wirken neben Boards und Kapitelbewertung wie neben dem Editor', async (t) => {
  const { asideStep, changeAsides } = await import('../../public/js/app/aside-change.js');
  const { asideHotkeyMethods } = await import('../../public/js/editor/aside-hotkeys.js');
  const had = shell.boardChats;
  t.after(() => { shell.boardChats = had; });
  const at = (flag, over = {}) => {
    shell.boardChats = Object.fromEntries(['plot', 'ideen', 'recherche'].map(b => [b, { open: false, zoom: false }]));
    const r = Object.assign(root([null, null, false, false, false, 1400]), asideHotkeyMethods, { canOpenPageAside: () => false, showEditorCard: false, [flag]: true }, over);
    return r;
  };
  for (const [board, flag] of [['plot', 'showPlotCard'], ['ideen', 'showIdeenBoardCard'], ['recherche', 'showRechercheCard']]) {
    const r = at(flag);
    const chat = () => shell.boardChats[board];
    const zoomed = () => r.asideSplitClass(board)['aside-split--zoom'];
    await r.toggleAsideZoom();
    assert.equal(zoomed(), false, `${board}: ohne Spalte nichts zu vergrössern`);
    changeAsides(r, { type: 'chat', board, open: true });
    await r.toggleAsideZoom();
    assert.deepEqual([zoomed(), r.asideZoom], [true, false], `${board}: gross, der Notebook-Editor bleibt`);
    await r.toggleAsideZoom();
    assert.equal(zoomed(), false);
    await r.toggleAsideZoom();
    changeAsides(r, { type: 'chat', board, open: false });
    assert.deepEqual({ ...chat() }, { open: false, zoom: false }, `${board}: Schliessen beendet «kurz gross»`);
    changeAsides(r, { type: 'chat', board, open: true });
    r.ablagePanelOpen = true;
    assert.equal(r.canSwapAsides(), false, `${board}: die Ablage steht immer oben`);
    r.closeAsideColumn();
    assert.deepEqual([chat().open, r.ablagePanelOpen], [false, false], `${board}: Spalte zu, samt Ablage`);
  }

  const k = at('showKapitelReviewCard', { asideSlot: 'ideen-chapter', ablagePanelOpen: true, ablageOnTop: true });
  assert.equal(k.asideTop, 'ablage');
  k.swapAsides();
  assert.equal(k.asideTop, 'ideen-chapter', 'Kapitelbewertung: getauscht');
  await k.toggleAsideZoom();
  assert.equal(k.asideSplitClass('kapitel')['aside-split--zoom'], true);
  k.closeAsideColumn();
  assert.deepEqual([k.asideSlot, k.ablagePanelOpen, k.asideZoom], [null, false, false]);

  const n = at('showEditorCard', { asideSlot: 'chat', asideSecond: 'ideen' });
  n.closeAsideColumn();
  assert.deepEqual([n.asideSlot, n.asideSecond], [null, null]);

  // Ein Board räumt beim Buchwechsel auf, während neben dem Editor gearbeitet wird.
  const other = at('showEditorCard', { asideSlot: 'chat', asideZoom: true });
  other._asideSeq = 5;
  changeAsides(other, { type: 'chat', board: 'plot', open: false });
  assert.deepEqual([other.asideSlot, other.asideZoom, other._asideSeq], ['chat', true, 5], 'fremdes Board lässt Leiste und ladendes Öffnen in Ruhe');
  assert.deepEqual(asideStep({ view: 'plot', chatOpen: false, chats: { plot: { open: false, zoom: false } } }, { type: 'zoom', on: true }).chats.plot.zoom, false);
});

test('Palette bietet die Operationen nur an, wo sie etwas tun', () => {
  const r = root([null, null, false, false, false, 1400]);
  const ops = (over) => Object.assign(r, { asideSlot: null, asideSecond: null, ablagePanelOpen: false }, over).asideOperations();
  assert.deepEqual(ops({}), { zoom: true, swap: false, column: false }, 'Editor: öffnet die letzte gross');
  assert.deepEqual(ops({ asideSlot: 'chat' }), { zoom: true, swap: false, column: true });
  assert.deepEqual(ops({ asideSlot: 'chat', asideSecond: 'ideen' }), { zoom: true, swap: true, column: true });
  Object.assign(r, { showEditorCard: false, canOpenPageAside: () => false });
  assert.deepEqual(ops({ ablagePanelOpen: true }), { zoom: false, swap: false, column: false }, 'andere Karte, Ablage hängt');
});

test('«Kurz gross» ändert nichts, wo die Leiste unter dem Text steht', async () => {
  const { asideStep } = await import('../../public/js/app/aside-change.js');
  const s = { view: 'notebook', slot: 'chat', chats: {} };
  assert.equal(asideStep(s, { type: 'zoom' }).zoom, false, 'sonst spränge sie beim Verbreitern auf');
  assert.equal(asideStep({ ...s, besideFits: true }, { type: 'zoom' }).zoom, true);
});
