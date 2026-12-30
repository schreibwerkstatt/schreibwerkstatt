// Schreib- und Ladewege des Ideen-Boards (public/js/book/ideen-board/actions.js,
// move.js, add.js) mit schlichtem `this`; Alpine-Stores und Root sind Attrappen.
//
// DIE INVARIANTEN:
//   1. Umzug (Bahn, auch mit Stufe): das Undo kennt die Quellzelle VOR dem
//      Schreiben — samt der gezogenen Idee —, sonst landet sie oben statt an
//      ihrem Platz. Ihr Veraltet-Signal des alten Orts fällt.
//   2. Ein stilles Laden, das ein lautes überholt und gleiche Daten findet,
//      räumt die Ladeanzeige ab (sonst bliebe das Raster ausgeblendet).
//   3. Eine Sammelaktion hält `busy` über alle Schreibschritte.
//   4. Anlegen mehrerer Zeilen: wechselt mittendrin das Buch, landet nichts im
//      Board des neuen Buchs.
import { test, beforeEach } from 'node:test';
import { strict as assert } from 'node:assert';

globalThis.window = globalThis;
const nav = { selectedBookId: 5, tree: [] };
globalThis.Alpine = { store: (n) => (n === 'nav' ? nav : n === 'badges' ? {} : {}) };
globalThis.__app = {
  t: (k) => k, tn: (k, n) => `${k}#${n}`,
  showIdeenBoardCard: false, appConfirm: async () => true,
};

let fetchImpl;
globalThis.fetch = async (url, opts = {}) => fetchImpl(String(url), opts);
const okJson = (body) => ({ ok: true, status: 200, json: async () => body, clone() { return this; } });

const { ideenBoardActions } = await import('../../public/js/book/ideen-board/actions.js');
const { ideenBoardHistory } = await import('../../public/js/book/ideen-board/history.js');
const { ideenBoardAdd } = await import('../../public/js/book/ideen-board/add.js');
const { ideenBoardList } = await import('../../public/js/book/ideen-board/list.js');
const { ideenLinkMethods } = await import('../../public/js/book/ideen-links.js');
const { selectionState, selectionMethods } = await import('../../public/js/selection-bar.js');

function card(ideen, extra = {}) {
  return {
    ideen, laneOrder: [], stages: ['offen', 'in_arbeit', 'erledigt', 'verworfen'],
    rewrittenIds: [], busy: false, loading: false, errorMessage: '', _memos: {}, _busyHold: 0,
    _historyGroup: null, recs: [], newContent: '', newLaneKey: 'book:0',
    ...selectionState(), ...selectionMethods,
    ...ideenLinkMethods, ...ideenBoardActions, ...ideenBoardHistory, ...ideenBoardAdd, ...ideenBoardList,
    _pushUndo(rec) { this.recs.push(rec); },
    _clearHistory() {}, _pruneSelection() {}, closeActionMenu() {}, _releasePickerPopover() {},
    async _ensureBoardSortables() {}, _destroyBoardSortables() {},
    isOutdatedIdee: () => false,
    $nextTick: (fn) => fn?.(),
    $refs: {},
    ...extra,
  };
}
const idee = (id, over = {}) => ({ id, book_id: 5, page_id: 7, chapter_id: null, status: 'offen', sort_order: id, content: `I${id}`, created_at: '2026-01-01T00:00:00Z', ...over });

beforeEach(() => { nav.selectedBookId = 5; fetchImpl = async () => okJson({}); });

test('Umzug in andere Bahn und Stufe: cellBefore trägt die Quellzelle samt gezogener Idee', async () => {
  const c = card([idee(1), idee(2), idee(3)], { rewrittenIds: [2] });
  fetchImpl = async (url, opts) => okJson({ ...idee(2), ...JSON.parse(opts.body), page_id: 9, sort_order: 0 });
  const row = await c._reanchorIdee(c.ideen[1], 'page:9', 'in_arbeit');
  assert.ok(row);
  assert.equal(c.recs.length, 1);
  assert.deepEqual(c.recs[0].cellBefore, [1, 2, 3]);
  assert.deepEqual(c.rewrittenIds, [], 'Veraltet-Signal des alten Orts fällt');
});

test('Umzug ohne Stufenwechsel: auch dann kennt das Undo die Quellzelle', async () => {
  const c = card([idee(1), idee(2)]);
  fetchImpl = async () => okJson({ ...idee(1), page_id: 9, sort_order: 0 });
  await c._reanchorIdee(c.ideen[0], 'page:9');
  assert.deepEqual(c.recs[0].cellBefore, [1, 2]);
});

test('Stilles Laden: während des Ladens umsortiert → die ältere Antwort dreht es nicht zurück', async () => {
  for (const putZuerst of [true, false]) {
    const alt = [idee(1), idee(2)];
    const c = card(structuredClone(alt));
    c._cellIdsOf = () => [1, 2];
    let server = structuredClone(alt);
    let freeGet, freePut;
    const getGate = new Promise((r) => { freeGet = r; });
    const putGate = new Promise((r) => { freePut = r; });
    let gets = 0;
    fetchImpl = async (url, opts) => {
      if (opts.method === 'PUT') {
        await putGate;
        const { ids } = JSON.parse(opts.body);
        server = server.map(i => ({ ...i, sort_order: ids.indexOf(i.id) + 1 }));
        return okJson({});
      }
      const snap = structuredClone(server);
      if (++gets === 1) await getGate;
      return okJson({ ideen: snap, stages: c.stages, rewritten_ids: [] });
    };
    const load = c.loadBoard({ silent: true });
    const save = c._saveCellOrder(2, [2, 1]);
    if (putZuerst) { freePut(); await save; freeGet(); await load; }
    else { freeGet(); await load; freePut(); await save; }
    const order = Object.fromEntries(c.ideen.map(i => [i.id, i.sort_order]));
    assert.deepEqual(order, { 1: 2, 2: 1 }, `neue Reihenfolge steht (PUT zuerst: ${putZuerst})`);
  }
});

test('Stilles Laden überholt lautes mit gleichen Daten: Ladeanzeige wird abgeräumt', async () => {
  const rows = [idee(1)];
  const board = { ideen: rows, stages: ['offen', 'in_arbeit', 'erledigt', 'verworfen'], auto_check: true, rewritten_ids: [] };
  const c = card(structuredClone(rows));
  let release;
  const gate = new Promise((r) => { release = r; });
  let n = 0;
  fetchImpl = async () => { n++; if (n === 1) await gate; return okJson(structuredClone(board)); };
  const loud = c.loadBoard();
  await Promise.resolve();
  assert.equal(c.loading, true);
  await c.loadBoard({ silent: true });
  release();
  await loud;
  assert.equal(c.loading, false);
});

test('Sammelaktion: busy bleibt zwischen den einzelnen PATCHs gesetzt', async () => {
  const c = card([idee(1), idee(2), idee(3)]);
  c.selectedIds = [1, 2, 3];
  c.selectionVisibleIds = function () { return this.ideen.map(i => i.id); };
  const seen = [];
  fetchImpl = async (url, opts) => { seen.push(c.busy); return okJson({ ...idee(Number(url.split('/').pop())), ...JSON.parse(opts.body) }); };
  // Zwischen zwei Ideen prüfen: ein Drag sähe hier `busy`.
  const orig = c.setIdeeStatus;
  const between = [];
  c.setIdeeStatus = async function (...a) { const r = await orig.apply(this, a); between.push(this.busy); return r; };
  await c.bulkSetStatus('erledigt');
  assert.deepEqual(between, [true, true, true]);
  assert.equal(c.busy, false, 'danach frei');
});

test('Anlegen mehrerer Zeilen: Buchwechsel mittendrin — nichts im neuen Board', async () => {
  const c = card([]);
  c.newContent = 'eins\nzwei\ndrei';
  let n = 0;
  fetchImpl = async () => { n++; if (n === 1) nav.selectedBookId = 6; return okJson(idee(100 + n, { page_id: null })); };
  await c.addIdee();
  assert.deepEqual(c.ideen, []);
  assert.equal(n, 1, 'nach dem Wechsel wird nicht weiter angelegt');
});

test('Verschieben-Auswahl: geschlossen baut sie keine Zielliste, offen bleibt sie referenzstabil', () => {
  const c = card([idee(1)], { assigningId: null });
  let built = 0;
  c.newLaneOptions = () => { built++; return [{ value: 'book:0' }, { value: 'page:7' }, { value: 'page:9' }]; };
  c._laneKeyOf = (i) => `page:${i.page_id}`;
  c.laneOrder = [{ key: 'page:7' }, { key: 'page:9' }];
  assert.deepEqual(c.assignTargetOptions(), []);
  assert.equal(c.assignTargetOptions(), c.assignTargetOptions());
  assert.equal(built, 0);

  c.assigningId = 1;
  const open = c.assignTargetOptions();
  assert.deepEqual(open.map(o => o.value), ['book:0', 'page:9']);
  assert.equal(c.assignTargetOptions(), open);
  // Andere Idee an anderem Ort: andere Ziele.
  c.ideen = [idee(1), idee(2, { page_id: 9 })];
  c.assigningId = 2;
  assert.deepEqual(c.assignTargetOptions().map(o => o.value), ['book:0', 'page:7']);
});

test('Stilles Laden überholt lautes und scheitert: Ladeanzeige weg, Fehler gemeldet', async () => {
  const c = card([]);
  let release;
  const gate = new Promise((r) => { release = r; });
  let n = 0;
  fetchImpl = async () => { if (++n === 1) { await gate; return okJson({ ideen: [] }); } throw new Error('Netz weg'); };
  const loud = c.loadBoard();
  await c.loadBoard({ silent: true });
  release();
  await loud;
  assert.equal(c.loading, false);
  assert.ok(c.errorMessage);
});

test('Umsortieren scheitert nach dem Buchwechsel: keine Meldung im neuen Buch', async () => {
  const c = card([idee(1), idee(2)], { errorMessage: '' });
  c._cellIdsOf = () => [1, 2];
  fetchImpl = async () => { nav.selectedBookId = 6; c.ideen = [idee(1, { book_id: 6, sort_order: 9 })]; throw new TypeError('offline'); };
  await c._saveCellOrder(2, [2, 1]);
  assert.equal(c.errorMessage, '');
  assert.equal(c.ideen[0].sort_order, 9, 'die Idee des neuen Buchs bleibt unberührt');
});

test('Undo einer Sammel-Löschung während eines Buchwechsels: alles zurück ins alte Buch, neues Brett unberührt', async () => {
  const c = card([]);
  const posted = [];
  fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    posted.push(body.book_id);
    nav.selectedBookId = 6; // Wechsel, während die erste Idee zurückkommt
    c.ideen = [idee(99, { book_id: 6 })];
    return okJson({ ...body, id: 100 + posted.length });
  };
  await c._applyInverse({ kind: 'delete-ideen', snaps: [{ id: 1, row: idee(1) }, { id: 2, row: idee(2) }] });
  assert.deepEqual(posted, [5, 5]);
  assert.deepEqual(c.ideen.map((i) => i.id), [99]);
});
