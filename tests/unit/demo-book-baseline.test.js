'use strict';
// Das mitgelieferte Beispielbuch (Onboarding) ist nicht «heute geschrieben»: wie nach
// einem Import steht der Vortag auf demselben Umfang, der Heute-Ring beginnt bei 0.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('demo-baseline');

const { db } = require('../../db/schema');
const appUsers = require('../../db/app-users');
const { localIsoDate, localIsoDaysAgo } = require('../../lib/local-date');
const { createDemoBook } = require('../../lib/demo-book');

test('Beispielbuch: Vortags-Baseline mit vollem Umfang, Zuwachs als Import gebucht', async () => {
  appUsers.createUser({ email: 'neu@x.test', displayName: 'Neu', globalRole: 'user', status: 'active' });
  const { bookId } = await createDemoBook('neu@x.test');
  const row = (d) => db.prepare('SELECT chars, words, page_count, imported_chars FROM book_stats_history WHERE book_id = ? AND recorded_at = ?').get(bookId, d);
  const today = row(localIsoDate());
  const yesterday = row(localIsoDaysAgo(1));
  assert.ok(today?.chars > 1000);
  assert.deepEqual(yesterday, today);
  assert.equal(today.imported_chars, today.chars);
});
