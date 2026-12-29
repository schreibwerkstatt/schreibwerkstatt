'use strict';
// POST /quote-pages/:book_id: Abschnitt, in dem ein Zitat heute steht (lib/quote-pages.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

const B = 98, U = 'tester@test.dev', FREMD = 'fremd@test.dev';
let ctx, srv;
test.before(async () => {
  ctx = bootstrap();
  const appUsers = require('../../db/app-users');
  for (const email of [U, FREMD]) if (!appUsers.getUser(email)) appUsers.createUser({ email });
  ctx.dbSeed.setBook({
    chapters: [{ id: 9891, book_id: B, name: 'Eins' }, { id: 9892, book_id: B, name: 'Zwei' }],
    pages: [
      { id: 9801, book_id: B, chapter_id: 9891, name: 'A', updated_at: '2026-01-01' },
      { id: 9802, book_id: B, chapter_id: 9892, name: 'B', updated_at: '2026-01-01' },
    ],
    pageBodies: {
      9801: '<p>Niemand sah ihr nach.</p>',
      9802: `<p>Niemand sah ihr nach.</p><p>${'Wort '.repeat(30000)}</p><p>Der Regen <em>hörte</em> nie auf.</p>`,
    },
  });
  ctx.dbSchema.db.prepare('UPDATE books SET owner_email = ? WHERE book_id = ?').run(U, B);
  require('../../db/book-access').grantAccess(B, U, 'owner', U);
  srv = await startApp({ user: U, mount: (app) => app.use('/quote-pages', require('../../routes/quote-pages')) });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });
const post = (quotes) => srv.api('POST', `/quote-pages/${B}`, { quotes });

test('Kapitel geht vor, sonst erster Treffer; tief im Abschnitt; erfunden = null', async () => {
  const { status, json } = await post([
    { zitat: 'Niemand sah ihr nach.' },
    { zitat: 'Niemand sah ihr nach.', chapter_id: 9892 },
    { zitat: '«Der Regen hörte nie auf»', chapter_id: 9891 },
    { zitat: 'Das steht nirgends im Buch.' },
    { zitat: '' },
  ]);
  assert.equal(status, 200);
  assert.deepEqual(json.pages, [9801, 9802, 9802, null, null]);
});
test('kaputter Body: 400', async () => {
  assert.equal((await srv.api('POST', `/quote-pages/${B}`, { quotes: 'x' })).status, 400);
});
