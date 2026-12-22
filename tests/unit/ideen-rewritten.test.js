'use strict';
// Veraltet-Signal des Ideen-Boards: «Abschnitt seit der Idee stark umgeschrieben»
// (lib/ideen-rewritten.js) und der geteilte Wortvergleich (lib/word-diff.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { changedWordCount, wordBag, bagSize } = require('../../lib/word-diff');
const { isRewritten, REWRITE_MIN_WORDS } = require('../../lib/ideen-rewritten');

const words = (n, w = 'wort') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');

test('word-diff: Multimenge, Gross/Klein egal', () => {
  assert.equal(changedWordCount('a b c', 'A B C'), 0);
  assert.equal(changedWordCount('a b c', 'a b d'), 2);
  assert.equal(bagSize(wordBag('x x y')), 3);
});

test('isRewritten: leerer Abschnitt, seither geschrieben → umgeschrieben', () => {
  assert.equal(isRewritten('', words(REWRITE_MIN_WORDS)), true);
});

test('isRewritten: unter der Wortschwelle nie', () => {
  assert.equal(isRewritten('', words(REWRITE_MIN_WORDS - 1)), false);
});

test('isRewritten: langer Abschnitt, kleiner Anteil geändert → nicht umgeschrieben', () => {
  const base = words(1000);
  const after = `${base} ${words(100, 'neu')}`; // 100 von 1000 = 10 %
  assert.equal(isRewritten(base, after), false);
});

test('isRewritten: ab einem Fünftel des alten Umfangs → umgeschrieben', () => {
  const base = words(200);
  assert.equal(isRewritten(base, `${base} ${words(40, 'neu')}`), true);   // 40/200 = 20 %
  assert.equal(isRewritten(base, `${base} ${words(39, 'neu')}`), false);  // unter Wortschwelle
});

// Abschnitt und Revision werden gestubbt: geprüft wird, ab WANN gemessen wird
// (Anker-Zeitpunkt statt Anlegedatum) und dass ein Treffer im Cache den
// Abschnitt nicht lädt — das Board fragt das Signal bei jedem (stillen) Laden.
test('rewrittenIdeenIds: misst ab anchored_at; Cache-Treffer lädt den Abschnitt nicht', async () => {
  const contentStore = require('../../lib/content-store');
  const revs = require('../../db/page-revisions');
  const { rewrittenIdeenIds } = require('../../lib/ideen-rewritten');
  const orig = { listPages: contentStore.listPages, loadPage: contentStore.loadPage, bodyAt: revs.bodyAt, revisionIdAt: revs.revisionIdAt };
  const OLD = '2020-01-01T00:00:00.000Z';
  const MOVED = '2024-01-01T00:00:00.000Z';
  const current = words(300);
  let loads = 0;
  const asked = [];
  contentStore.listPages = async () => [{ id: 7, updated_at: 'u1' }];
  contentStore.loadPage = async () => { loads++; return { html: `<p>${current}</p>`, updated_at: 'u1' }; };
  // Vor dem Umzug war der Abschnitt leer, beim Umzug schon im heutigen Stand.
  revs.revisionIdAt = (pid, at) => { asked.push(at); return at < MOVED ? { id: 1 } : { id: 2 }; };
  revs.bodyAt = (pid, at) => (at < MOVED ? { id: 1, body_html: '' } : { id: 2, body_html: `<p>${current}</p>` });
  try {
    const idee = { id: 1, book_id: 3, page_id: 7, status: 'offen', created_at: OLD, anchored_at: MOVED };
    assert.deepEqual(await rewrittenIdeenIds([idee], {}), [], 'seit dem Umzug unverändert');
    assert.deepEqual(asked, [MOVED]);
    assert.deepEqual(await rewrittenIdeenIds([{ ...idee, id: 2, anchored_at: null }], {}), [2], 'ohne Anker-Zeitpunkt: ab Anlage');
    const before = loads;
    assert.deepEqual(await rewrittenIdeenIds([idee], {}), []);
    assert.equal(loads, before, 'Cache-Treffer: kein loadPage');
  } finally {
    Object.assign(contentStore, { listPages: orig.listPages, loadPage: orig.loadPage });
    Object.assign(revs, { bodyAt: orig.bodyAt, revisionIdAt: orig.revisionIdAt });
  }
});
