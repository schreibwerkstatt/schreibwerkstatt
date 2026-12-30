// Word-Rücklauf in der Word-Export-Karte (public/js/cards/docx-review-slice.js),
// ohne Alpine: späte Antworten nach Buch- oder Dateiwechsel, «Alle übernehmen»
// über mehrere Abschnitte mit Fehlern, verschwundene Absätze.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
let calls; let routes; let confirms; let status; let refetched;
const json = (st, body) => ({ ok: st < 400, status: st, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body), clone() { return json(st, body); } });
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent ??= class { constructor(t, o) { this.type = t; Object.assign(this, o); } };
globalThis.Alpine = { store: (n) => (n === 'nav' ? nav : {}) };
globalThis.fetch = async (url, opts = {}) => {
  const key = `${opts.method || 'GET'} ${url.split('?')[0]}`;
  calls.push([key, opts.body]);
  const h = routes[key];
  return h ? h(url, opts) : json(200, {});
};

// Gegenstück zum gemeinsamen Ablauf (comment-suggestion-bulk.js), hier nur sein Vertrag.
const perPage = {};
const { contentRepo } = await import('../../public/js/repo/content.js');
contentRepo.loadPage = async (id) => { calls.push([`load ${id}`]); throw perPage[id]; };
const { docxReviewSlice } = await import('../../public/js/cards/docx-review-slice.js');

const card = () => {
  nav.selectedBookId = 1;
  calls = []; routes = {}; confirms = []; status = []; refetched = 0;
  globalThis.__app = {
    currentPage: null, editMode: false, saveApplying: null,
    t: (k, x) => (x ? `${k} ${JSON.stringify(x)}` : k), tn: (k, n) => `${k}:${n}`,
    appConfirm: async (o) => { confirms.push(o); return true; },
    setStatus: (m) => status.push(m), refreshShareCommentCounts() {},
    _refetchCurrentPage: async () => { refetched++; },
  };
  return docxReviewSlice();
};
const file = (name) => ({ name, arrayBuffer: async () => new ArrayBuffer(1) });
const gate = () => { let open; const p = new Promise(r => { open = r; }); return { p, open }; };

test('Vorschau: Antwort nach Buch- oder Dateiwechsel landet nicht in der Karte', async () => {
  const c = card();
  const g = gate();
  routes['POST /jobs/word-review/preview'] = async (url) => { if (url.includes('a.docx')) await g.p; return json(200, { of: url.includes('a.docx') ? 'a' : 'b' }); };
  const first = c.pickReviewFile(file('a.docx'));
  await c.pickReviewFile(file('b.docx'));
  assert.equal(c.reviewPreview.of, 'b');
  g.open();
  await first;
  assert.equal(c.reviewPreview.of, 'b', 'alte Vorschau überschreibt die neue nicht');
  // Buchwechsel währenddessen.
  const g2 = gate();
  routes['POST /jobs/word-review/preview'] = async () => { await g2.p; return json(500, {}); };
  const late = c.pickReviewFile(file('c.docx'));
  nav.selectedBookId = 2;
  c._resetReview();
  g2.open();
  await late;
  assert.equal(c.reviewPreview, null);
  assert.equal(c.reviewError, '');
  assert.equal(c.reviewBusy, false);
});

test('Importieren: nach Buchwechsel startet kein Poller in der neuen Karte', async () => {
  const c = card();
  const g = gate();
  c.reviewFile = file('a.docx'); c.reviewPreview = { suggestions: 1 };
  routes['POST /jobs/word-review'] = async () => { await g.p; return json(202, { jobId: 'j1' }); };
  const run = c.importReview();
  c._resetReview();
  g.open();
  await run;
  assert.equal(c._reviewPoll, null);
  assert.equal(c.reviewBusy, false);
});

test('Fehlercodes der Vorschau werden übersetzt', async () => {
  const c = card();
  routes['POST /jobs/word-review/preview'] = async () => json(429, { error_code: 'PREVIEW_PENDING' });
  await c.pickReviewFile(file('a.docx'));
  assert.match(c.reviewError, /docxReview\.error\.previewPending/);
});

test('«Alle übernehmen»: Rückfrage nennt die Aktion, ein Fehler hält die übrigen Abschnitte nicht auf', async () => {
  const c = card();
  globalThis.__app.currentPage = { id: 13 };
  globalThis.__app.editMode = true;
  perPage[11] = Object.assign(new Error('x'), { status: 500 });
  perPage[12] = Object.assign(new Error('x'), { status: 500 });
  routes['GET /share/api/review-imports/7/open'] = async () => json(200, [
    { id: 1, page_id: 11, suggestion_kind: 'replace' }, { id: 2, page_id: 12, suggestion_kind: 'replace' },
    { id: 3, page_id: 12, suggestion_kind: 'replace' }, { id: 4, page_id: 13, suggestion_kind: 'replace' },
    { id: 5, page_id: null, suggestion_kind: 'replace' }, { id: 6, page_id: null, suggestion_kind: 'delete_block', suggestion_text: '' },
  ]);
  routes['GET /share/api/review-imports'] = async () => json(200, []);
  await c.acceptAllOfImport({ id: 7, filename: 'a.docx', open_suggestions: 6 });
  assert.equal(confirms[0].confirmLabel, 'share.comments.suggestion.accept');
  assert.deepEqual(calls.filter(x => x[0].startsWith('load')).map(x => x[0]), ['load 11', 'load 12']);
  // Löschung eines Absatzes, den es nicht mehr gibt: erledigt.
  const patch = calls.filter(x => x[0].startsWith('PATCH'));
  assert.deepEqual(patch.map(x => x[0]), ['PATCH /share/api/comments/6/suggestion']);
  assert.deepEqual(c.reviewAcceptNotes, ['docxReview.accept.failed:3', 'docxReview.accept.busy:1', 'docxReview.accept.gone:1']);
  assert.match(status.at(-1), /docxReview\.accept\.partial \{"n":1,"m":5\}/);
  assert.equal(c.reviewAcceptingId, null);
});

test('«Alle übernehmen»: Buchwechsel während der Rückfrage bricht ab', async () => {
  const c = card();
  globalThis.__app.appConfirm = async () => { nav.selectedBookId = 2; return true; };
  await c.acceptAllOfImport({ id: 7, filename: 'a.docx', open_suggestions: 1 });
  assert.deepEqual(calls, []);
});

test('«Alle übernehmen»: gelöschter Absatz, dessen Text noch im Buch steht (verschmolzen), bleibt offen', async () => {
  const c = card();
  routes['GET /share/api/review-imports/7/open'] = async () => json(200, [
    { id: 6, page_id: null, text_page_id: 12, suggestion_kind: 'delete_block', suggestion_text: '' },
  ]);
  routes['GET /share/api/review-imports'] = async () => json(200, []);
  await c.acceptAllOfImport({ id: 7, filename: 'a.docx', open_suggestions: 1 });
  assert.deepEqual(calls.filter(x => x[0].startsWith('PATCH')), []);
  assert.deepEqual(c.reviewAcceptNotes, ['docxReview.accept.stands:1']);
});
