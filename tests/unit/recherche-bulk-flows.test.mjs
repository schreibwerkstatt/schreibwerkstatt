// Mehrfachauswahl + Verknüpfen der Recherche-Karte: was das Rückgängig nach
// einer Verknüpfung löst, und wie die Auswahl ein Neuladen übersteht.
// Methoden-Objekte mit schlichtem `this` (wie recherche-card-flows.test.mjs);
// fetch, Alpine-Store und Root (`window.__app`) sind Attrappen.
import { test, beforeEach } from 'node:test';
import { strict as assert } from 'node:assert';

globalThis.window = globalThis;
const nav = { selectedBookId: 1 };
globalThis.Alpine = { store: (name) => (name === 'nav' ? nav : name === 'badges' ? {} : { jobQueueItems: [] }) };

let calls = [];
let responder = () => ({ status: 200, body: {} });
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), opts, body: opts.body ? JSON.parse(opts.body) : null });
  const { status = 200, body = {} } = (await responder(String(url), opts, calls.length)) || {};
  return { ok: status >= 200 && status < 300, status, json: async () => body, clone() { return this; } };
};
const tKey = (k, p) => (p && Object.keys(p).length ? `${k}|${JSON.stringify(p)}` : k);
globalThis.__app = {
  t: tKey,
  tn: (k, n, p) => tKey(n === 1 ? `${k}One` : k, { ...p, n }),
  appConfirm: async () => true,
};

const { rechercheBulkState, rechercheBulkMethods } = await import('../../public/js/book/recherche/bulk.js');
const { rechercheHistoryMethods } = await import('../../public/js/book/recherche/history.js');
const { rechercheLinkMethods } = await import('../../public/js/book/recherche/links.js');
const { rechercheBoardMethods } = await import('../../public/js/book/recherche/board.js');

function card(extra = {}) {
  const pushed = [];
  const c = {
    items: [], errorMessage: '', busy: false, loading: false, refreshing: false,
    detailItemId: null, detailEditing: false, linkPickerItemId: null, _memos: {},
    filterKind: '', filterTag: '', filterLinked: '', filterText: '',
    ...rechercheBulkState(),
    ...rechercheBoardMethods, ...rechercheLinkMethods, ...rechercheHistoryMethods, ...rechercheBulkMethods,
    _pushUndo(rec) { pushed.push(rec); },
    _clearHistory() {},
    closeDetail() {}, cancelLinkPicker() {}, _releasePickerPopover() {},
    _refreshRechercheCounts() {}, _loadTags() {}, ensureLinkTargets() {}, loadIdeaBacklinks() {},
    _trackRechercheFilter() {},
    _rechercheErrorText: () => 'err',
    ...extra,
  };
  c.pushed = pushed;
  return c;
}

beforeEach(() => {
  calls = [];
  responder = () => ({ status: 200, body: {} });
  nav.selectedBookId = 1;
});

test('Sammel-Verknüpfen: Rückgängig löst nur, was der Server als neu meldet (added_ids)', async () => {
  // Fundstück 1 hängt schon am Abschnitt 9 — dem kanonischen Anker des
  // Einabschnitts-Kapitels 5; die Karte sieht das am Schlüssel `chapter:5` nicht.
  const c = card({ items: [
    { id: 1, links: [{ target_kind: 'page', target_id: 9 }] },
    { id: 2, links: [] },
  ] });
  c.selectedIds = [1, 2];
  responder = (url) => (url.startsWith('/research/bulk') ? { body: { ok: true, count: 2, added_ids: [2] } } : { body: [] });
  await c.bulkApply('link', { target_kind: 'chapter', target_id: 5 });
  assert.equal(c.pushed.length, 1);

  calls = [];
  await c._applyResearchBulk(c.pushed[0], true);
  const unlink = calls.find(x => x.body?.action === 'unlink');
  assert.ok(unlink, 'unlink gesendet');
  assert.deepEqual(unlink.body.ids, [2]);
});

test('Einzel-Verknüpfen: am kanonischen Anker schon vorhanden → kein Rückgängig-Schritt', async () => {
  const link = { link_id: 3, target_kind: 'page', target_id: 9 };
  const c = card({ items: [{ id: 1, links: [link] }] });
  responder = () => ({ body: { id: 1, links: [link] } });
  assert.equal(await c.addLink(1, 'chapter', 5), true);
  assert.equal(c.pushed.length, 0);
});

test('Einzel-Verknüpfen: Rückgängig-Schritt trägt den gespeicherten Anker', async () => {
  const c = card({ items: [{ id: 1, links: [] }] });
  responder = () => ({ body: { id: 1, links: [{ link_id: 4, target_kind: 'page', target_id: 9 }] } });
  await c.addLink(1, 'chapter', 5);
  assert.equal(c.pushed.length, 1);
  assert.equal(c.pushed[0].target_kind, 'page');
  assert.equal(c.pushed[0].target_id, 9);
});

test('Neuladen: Markierungen, die die Liste nicht mehr zeigt, fallen aus der Auswahl', async () => {
  const c = card({ items: [{ id: 1 }, { id: 2 }] });
  c.selectedIds = [1, 2];
  c.filterTag = 'rom';
  responder = (url) => (url.startsWith('/research?') ? { body: [{ id: 1 }] } : { body: null });
  await c.loadRecherche();
  assert.deepEqual(c.selectedIds, [1]);
});

test('Status-Auswahl der Leiste: nach gescheitertem Request wieder leer (erneut wählbar)', async () => {
  const c = card({ items: [{ id: 1 }] });
  c.selectedIds = [1];
  c.bulkStatus = 'erledigt';
  responder = () => ({ status: 500, body: { error_code: 'X' } });
  await c.bulkSetStatus('erledigt');
  assert.equal(c.bulkStatus, '');
  assert.deepEqual(c.selectedIds, [1], 'Auswahl bleibt zum Wiederholen');
});

test('Stilles Laden: Bestand unterwegs geändert → die ältere Antwort dreht es nicht zurück', async () => {
  const c = card({ items: [{ id: 1, status: 'offen' }] });
  let release;
  const gate = new Promise((r) => { release = r; });
  let lists = 0;
  responder = async (url) => {
    if (!url.startsWith('/research?')) return { body: {} };
    if (++lists === 1) { await gate; return { body: [{ id: 1, status: 'offen' }] }; }
    return { body: [{ id: 1, status: 'eingearbeitet' }] };
  };
  const load = c.loadRecherche({ silent: true });
  c.items = [{ id: 1, status: 'eingearbeitet' }];
  release();
  await load;
  assert.equal(c.items[0].status, 'eingearbeitet');
  assert.equal(lists, 2, 'einmal frisch geholt');
});
