'use strict';
// lib/share-tts-guard.js: die Inhaltsprüfung lädt die Wortmenge eines Links
// höchstens einmal gleichzeitig — sonst belegt ein einzelner Leser mit einem
// Stoss Anfragen beide Worker der `view`-Spur, und andere Leser warten.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('share-tts-guard');
require('../../db/migrations').runMigrations();

const H = require('../../lib/share-helpers');
const guard = require('../../lib/share-tts-guard');

const link = (token) => ({ kind: 'page', token, book_id: 1, page_id: 1 });

async function withLoader(impl, fn) {
  const orig = H.loadContentForLink;
  let calls = 0;
  H.loadContentForLink = async (l) => { calls++; await new Promise(r => setTimeout(r, 20)); return impl(l); };
  guard._resetForTests();
  try { await fn(() => calls); } finally { H.loadContentForLink = orig; }
}

test('60 gleichzeitige Anfragen eines Links → ein Laden, alle Antworten richtig', async () => {
  await withLoader(() => ({ title: 'T', html: '<p>Hallo Welt</p>' }), async (calls) => {
    const res = await Promise.all(Array.from({ length: 60 }, (_, i) => guard.isFromSharedContent(link('A'), i % 2 ? 'Hallo Welt' : 'Fremder Text')));
    assert.equal(calls(), 1);
    assert.deepEqual([res[0], res[1]], [false, true]);
    // Ein anderer Link lädt für sich.
    await guard.isFromSharedContent(link('B'), 'Hallo');
    assert.equal(calls(), 2);
  });
});

test('Gescheitertes Laden gibt den Platz wieder frei', async () => {
  let fail = true;
  await withLoader(() => { if (fail) throw new Error('kaputt'); return { title: '', html: '<p>Hallo</p>' }; }, async (calls) => {
    const res = await Promise.allSettled([1, 2, 3].map(() => guard.isFromSharedContent(link('C'), 'Hallo')));
    assert.ok(res.every(r => r.status === 'rejected'));
    assert.equal(calls(), 1);
    fail = false;
    assert.equal(await guard.isFromSharedContent(link('C'), 'Hallo'), true);
  });
});
