'use strict';
// Integration test: Schnell-Export GET /export/:scope/:id/:fmt (routes/export.js)
//   - Buch-ACL VOR dem Laden: fremdes Buch/Kapitel/Abschnitt antwortet gleich,
//     ob leer, gefuellt oder gar nicht vorhanden (kein Existenz-/Leer-Orakel)
//   - ohne Login 401 NOT_LOGGED_IN, auch fuer unbekannte IDs
//   - eigenes leeres Buch → weiterhin 400 BOOK_EMPTY
//   - PDF wartet auf den geteilten Satz-Slot; Verbindungsabbruch gibt den
//     Warteplatz frei

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let srv;
const OWNER = 'autor@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/export', require('../../routes/export'));
  } });
});
test.after(async () => {
  await srv.close();
  ctx.cleanup();
});
test.beforeEach(() => { srv.user = OWNER; });

test('fremde Einheiten: gleiche Antwort, ob leer, gefuellt oder unbekannt', async () => {
  const emptyBook = seedBook({ id: 9601, user: null, page: true, now: NOW });
  const fullBook = seedBook({ id: 9602, user: null, page: '<p>Text</p>', now: NOW });
  const cases = [
    `/export/book/${emptyBook.bookId}/md`,
    `/export/book/${fullBook.bookId}/md`,
    '/export/book/987654/md',
    `/export/chapter/${emptyBook.chapterId}/md`,
    `/export/chapter/${fullBook.chapterId}/md`,
    '/export/chapter/987654/md',
    `/export/page/${emptyBook.pageId}/md`,
    `/export/page/${fullBook.pageId}/md`,
    '/export/page/987654/md',
  ];
  for (const url of cases) {
    const r = await srv.api('GET', url);
    assert.equal(r.status, 403, `${url}: ${r.status} ${JSON.stringify(r.json)}`);
    assert.equal(r.json.error_code, 'NO_BOOK_ACCESS', url);
  }
  srv.user = null;
  for (const url of cases) {
    const r = await srv.api('GET', url);
    assert.equal(r.status, 401, url);
    assert.equal(r.json.error_code, 'NOT_LOGGED_IN', url);
  }
});

test('eigenes Buch: leer → 400 BOOK_EMPTY, gefuellt → 200', async () => {
  const empty = seedBook({ id: 9603, user: OWNER, page: true, now: NOW });
  const r = await srv.api('GET', `/export/book/${empty.bookId}/md`);
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'BOOK_EMPTY');
  const full = seedBook({ id: 9604, user: OWNER, page: '<p>Text</p>', now: NOW });
  const ok = await srv.api('GET', `/export/chapter/${full.chapterId}/md`);
  assert.equal(ok.status, 200);
  assert.match(ok.text, /Text/);
});

test('PDF wartet auf den Satz-Slot; Abbruch der Verbindung gibt den Warteplatz frei', async () => {
  const full = seedBook({ id: 9605, user: OWNER, page: '<p>Text</p>', now: NOW });
  const { withRenderSlot, renderSlotState } = require('../../lib/pdf-render-slot');
  let release;
  const holder = withRenderSlot(null, () => new Promise(r => { release = r; }));
  const ctrl = new AbortController();
  const req = srv.api('GET', `/export/book/${full.bookId}/pdf`, null, { signal: ctrl.signal }).catch(e => e);
  const until = async (pred) => {
    for (let i = 0; i < 100 && !pred(); i++) await new Promise(r => setTimeout(r, 10));
  };
  await until(() => renderSlotState().waiting === 1);
  assert.equal(renderSlotState().waiting, 1, 'Schnell-PDF wartet nicht auf den Slot');
  ctrl.abort();
  await req;
  await until(() => renderSlotState().waiting === 0);
  assert.equal(renderSlotState().waiting, 0, 'Warteplatz nach Abbruch nicht frei');
  release();
  await holder;
  assert.equal(renderSlotState().active, 0);
});
