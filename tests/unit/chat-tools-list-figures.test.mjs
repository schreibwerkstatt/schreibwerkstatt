// list_figures (Werkzeug-Katalog der agentischen Chats): der ganze Figurenkatalog
// samt Rolle (Kurzbeschreibung) muss beim Modell ankommen.
//  - 146 Figuren beim Prod-Deckel (24,5K Zeichen) passen in einen Aufruf — vorher
//    kamen 73 an (Default-Limit 50 bzw. Halbierung), bei sort=name nur A–K.
//  - Mehr Figuren als der Deckel trägt → next_offset; die Folgeaufrufe liefern den
//    Rest ohne Lücke und ohne Doppel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('chat-tools-list-figures');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const { db } = require('../../db/connection');
const { executeTool } = require('../../routes/jobs/chat-tools');

const USER = 'figs@x.test';
const BOOK_146 = 771401;
const BOOK_400 = 771402;
const NOW = '2026-01-01T00:00:00.000Z';
const PROD_CAP = 24558;

appUsers.createUser({ email: USER, displayName: 'Figs' });
schema.upsertBookByName(BOOK_146, 'Ensemble');
schema.upsertBookByName(BOOK_400, 'Grossensemble');

const ins = db.prepare(`INSERT INTO figures (book_id, fig_id, name, kurzname, typ, praesenz, rolle, user_email, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
function seed(book, n) {
  for (let i = 0; i < n; i++) {
    const name = `Figur ${String(i).padStart(3, '0')} Nachname`;
    ins.run(book, `fig_${i}`, name, i % 3 ? name : `F${i}`, 'randfigur', 'punktuell',
      `Rolle ${i}: ${'eine Kurzbeschreibung von der Länge einer echten Rolle im Buch '.slice(0, 80)}`, USER, NOW);
  }
}
seed(BOOK_146, 146);
seed(BOOK_400, 400);

const run = (book, input) => executeTool('list_figures', input, {
  bookId: book, userEmail: USER, resultCapChars: PROD_CAP, logger: { info() {}, warn() {} },
});
const COLS = ['fig_id', 'name', 'kurzname', 'typ', 'praesenz', 'mentions', 'rolle'];
const col = (_r, key) => COLS.indexOf(key);

test('146 Figuren mit Rolle passen beim Prod-Deckel in einen Aufruf', async () => {
  const r = await run(BOOK_146, { sort: 'name' });
  assert.ok(JSON.stringify(r).length <= PROD_CAP);
  assert.equal(r.total, 146);
  assert.equal(r.results.length, 146);
  assert.equal(r.next_offset, undefined);
  assert.equal(r.truncated, undefined);
  const rolle = col(r, 'rolle');
  assert.ok(r.results.every(f => String(f[rolle]).startsWith('Rolle ')));
});

test('Kurzname nur, wenn er vom Namen abweicht', async () => {
  const r = await run(BOOK_146, { sort: 'name' });
  const [id, name, kurz] = ['fig_id', 'name', 'kurzname'].map(k => col(r, k));
  const byId = Object.fromEntries(r.results.map(f => [f[id], f]));
  assert.equal(byId.fig_0[kurz], 'F0');
  assert.equal(byId.fig_1[kurz], null);
  assert.equal(byId.fig_1[name], 'Figur 001 Nachname');
});

test('mehr als der Deckel trägt → next_offset, Folgeaufrufe lückenlos', async () => {
  const seen = [];
  let offset = 0;
  let calls = 0;
  while (offset != null && calls < 10) {
    const r = await run(BOOK_400, { sort: 'name', offset });
    assert.ok(JSON.stringify(r).length <= PROD_CAP);
    assert.equal(r.total, 400);
    seen.push(...r.results.map(f => f[col(r, 'fig_id')]));
    if (r.next_offset != null) assert.match(r.paging_hint, /offset=/);
    offset = r.next_offset;
    calls++;
  }
  assert.ok(calls >= 2, 'sollte blättern');
  assert.equal(seen.length, 400);
  assert.equal(new Set(seen).size, 400);
});

test('offset setzt hinter dem letzten gezeigten Eintrag fort', async () => {
  const all = await run(BOOK_146, { sort: 'name' });
  const r = await run(BOOK_146, { sort: 'name', offset: 140 });
  assert.equal(r.offset, 140);
  assert.deepEqual(r.results, all.results.slice(140));
});

test('name filtert über Name und Kurzname, Gross-/Kleinschreibung egal', async () => {
  const r = await run(BOOK_400, { name: 'figur 012' });
  assert.equal(r.total, 400);
  assert.equal(r.matched, 1);
  assert.equal(r.results[0][col(r, 'fig_id')], 'fig_12');
  const k = await run(BOOK_400, { name: 'F3' });
  assert.ok(k.results.some(f => f[col(k, 'fig_id')] === 'fig_3'), 'Kurzname F3 trifft');
});

test('name ohne Treffer: leere Liste mit Hinweis, nicht still', async () => {
  const r = await run(BOOK_146, { name: 'Kamber' });
  assert.equal(r.matched, 0);
  assert.deepEqual(r.results, []);
  assert.match(r.hint, /Kamber/);
});
