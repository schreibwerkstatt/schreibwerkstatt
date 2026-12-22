// Mehrfachauswahl der Ideen-Liste (public/js/book/ideen-board/list.js):
// was nach einer teils gescheiterten Sammelaktion ausgewählt bleibt, und welche
// Auswahl «Zusammenführen» schon vor der Rückfrage abweist.
// Methoden-Objekte mit schlichtem `this`; Root (`window.__app`) ist eine Attrappe.
import { test, beforeEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

globalThis.window = globalThis;
let prompted = 0;
let calls = [];
globalThis.fetch = async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({}), clone() { return this; } }; };
globalThis.__app = {
  t: (k, p) => (p && Object.keys(p).length ? `${k}|${JSON.stringify(p)}` : k),
  tn: (k, n) => `${k}|${n}`,
  appPrompt: async () => { prompted++; return 'Text'; },
  appConfirm: async () => true,
};

const { ideenBoardList } = await import('../../public/js/book/ideen-board/list.js');
const { IDEE_MERGE_MAX_SOURCES } = await import('../../public/js/book/ideen-board/model.js');
const { selectionState, selectionMethods } = await import('../../public/js/selection-bar.js');

function card(ideen, extra = {}) {
  return {
    ideen, busy: false, errorMessage: '',
    ...selectionState(), ...selectionMethods, ...ideenBoardList,
    // Sichtbar = alle (Filter ist nicht Testgegenstand).
    selectionVisibleIds() { return this.ideen.map(i => i.id); },
    isStageActive: () => true,
    _beginHistoryGroup() {}, _endHistoryGroup() {},
    async _holdBusy(fn) { return fn(); },
    ...extra,
  };
}
const idee = (id, status = 'offen') => ({ id, status, content: `Idee ${id}`, created_at: `2026-01-0${(id % 9) + 1}T00:00:00Z` });

beforeEach(() => { prompted = 0; calls = []; });

test('Stufe setzen, teils gescheitert: nur Gescheitertes bleibt ausgewählt', async () => {
  const c = card([idee(1), idee(2), idee(3)], {
    async setIdeeStatus(i, status) { return i.id === 2 ? null : { ...i, status }; },
  });
  c.selectedIds = [1, 2, 3];
  await c.bulkSetStatus('erledigt');
  assert.deepEqual(c.selectedIds, [2]);
  assert.match(c.errorMessage, /ideenBoard\.bulk\.failed/);
});

test('Stufe setzen, alles gelungen: Auswahl leer', async () => {
  const c = card([idee(1), idee(2)], { async setIdeeStatus(i, status) { return { ...i, status }; } });
  c.selectedIds = [1, 2];
  await c.bulkSetStatus('erledigt');
  assert.deepEqual(c.selectedIds, []);
  assert.equal(c.errorMessage, '');
});

test('Zusammenführen mit offline angelegter Idee (temporäre Id): Hinweis, keine Rückfrage, kein Request', async () => {
  const c = card([idee(1), { ...idee(2), id: -7 }]);
  c.selectedIds = [1, -7];
  await c.bulkMerge();
  assert.equal(prompted, 0);
  assert.equal(calls.length, 0);
  assert.equal(c.errorMessage, 'ideenBoard.bulk.mergePending');
});

test('Zusammenführen über dem Deckel: Hinweis vor der Rückfrage', async () => {
  const list = Array.from({ length: IDEE_MERGE_MAX_SOURCES + 2 }, (_, k) => idee(k + 1));
  const c = card(list);
  c.selectedIds = list.map(i => i.id);
  await c.bulkMerge();
  assert.equal(prompted, 0);
  assert.equal(calls.length, 0);
  assert.match(c.errorMessage, /error\.MERGE_TOO_MANY/);
});

test('Deckel im Client = Deckel der Route (routes/ideen.js MAX_MERGE)', () => {
  const src = readFileSync(new URL('../../routes/ideen.js', import.meta.url), 'utf8');
  const m = src.match(/const MAX_MERGE = (\d+);/);
  assert.ok(m, 'MAX_MERGE in routes/ideen.js gefunden');
  assert.equal(IDEE_MERGE_MAX_SOURCES, Number(m[1]));
});
