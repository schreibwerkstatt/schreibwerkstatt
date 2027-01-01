'use strict';
// Gleiche Frage, gleiche Antwort: Stellen, die früher mit eigener Regel suchten, finden
// dasselbe wie der gemeinsame Kern (public/js/shared/text-search/).
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('text-search-divergences');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { locateQuote, applySplitSideEffects, prepareSplitTexts } = require('../../lib/content-store/backends/localdb-split-anchors');
const { buildMentionIndex, countMentions } = require('../../lib/catalog-mentions');
const { birthYearsFromEvents } = require('../../lib/figure-years');
const { validateBeziehungenDescriptions } = require('../../routes/jobs/komplett/figuren-merge');
const { findTermDays } = require('../../routes/jobs/rueckblick-facets');

const HEAD = 'Der Kopf erzählt etwas ganz anderes.';
const TAIL = 'Dann ging sie. «Ich komme nie mehr zurück», sagte Anna – und schwieg.';

test('Teilen: Beleg mit anderen Anführungszeichen, Strichen oder Satzzeichen zieht mit', () => {
  for (const q of [
    '«Ich komme nie mehr zurück», sagte Anna – und schwieg.',
    '"Ich komme nie mehr zurück", sagte Anna - und schwieg.',
    '«Ich komme nie mehr zurück» sagte Anna und schwieg.',
    'Kapitel 3: «Ich komme nie mehr zurück», sagt sie dort',
    'Dann ging sie. […] sagte Anna',
  ]) assert.equal(locateQuote(q, HEAD, TAIL), 'tail', q);
});

test('Teilen: in beiden Hälften, nur im Kopf, nirgends oder zu kurz bleibt beim Kopf', () => {
  assert.equal(locateQuote('sagte Anna – und schwieg', TAIL, TAIL), null);
  assert.equal(locateQuote('erzählt etwas ganz', HEAD, TAIL), null);
  assert.equal(locateQuote('«Das steht nirgends im Text»', HEAD, TAIL), null);
  assert.equal(locateQuote('Anna', HEAD, TAIL), null);
  // Ein langer Auszug mit verändertem Ende entscheidet über seinen Anfang.
  const lang = 'Der Wagen rollte langsam über die Brücke und hielt vor dem alten Haus am Fluss';
  assert.equal(locateQuote(`${lang}, später gekürzt`, HEAD, `${lang}. Ende.`), 'tail');
});

test('Teilen: in Stücken vorbereitet ergibt dieselbe Vergleichsform wie am Stück', async () => {
  const { normalizeForQuoteMatch } = require('../../lib/text-search');
  const text = `${HEAD} Er – «nein», sagte sie … und ging. `.repeat(2000).trim();
  const [streng, locker] = await prepareSplitTexts(`<p>${text}</p>`, `<p>${TAIL}</p>`);
  assert.equal(streng.head, normalizeForQuoteMatch(text));
  assert.equal(locker.head, normalizeForQuoteMatch(text, { ignorePunctuation: true }));
  assert.equal(streng.tail, normalizeForQuoteMatch(TAIL));
});

test('Teilen: Ort als ganzes Wort, «übernehmen» nennt nicht Bern', () => {
  const now = '2027-01-01T00:00:00.000Z';
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (1, 'B', ?, ?)").run(now, now);
  for (const p of [10, 11]) db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, 1, ?, ?)').run(p, `S${p}`, now);
  const id = db.prepare("INSERT INTO locations (book_id, loc_id, name, erste_erwaehnung_page_id, updated_at) VALUES (1, 'l1', 'Bern', 10, ?)").run(now).lastInsertRowid;
  applySplitSideEffects({ pageId: 10, newId: 11, bookId: 1, headHtml: '<p>Er wird es übernehmen.</p>', tailHtml: '<p>Berns Gassen.</p>', prevUpdatedAt: 'x', now });
  assert.equal(db.prepare('SELECT erste_erwaehnung_page_id AS p FROM locations WHERE id = ?').get(id).p, 11);
});

test('Erwähnungen: Klammerzusatz eines Orts gehört nicht zum gesuchten Namen', async () => {
  const idx = buildMentionIndex([{ kind: 'location', id: 1, user: null, names: ['Genua (Italien)'] }]);
  assert.deepEqual(await countMentions('In Genua regnet es.', idx), [{ kind: 'location', id: 1, count: 1 }]);
});

test('Geburt: «Annas Geburt» gehört Anna', () => {
  const ev = (fid, fname) => ({ fid, fname, fkurz: null, eid: 1, y: 1990, subtyp: 'geburt', ereignis: 'Annas Geburt' });
  assert.deepEqual([...birthYearsFromEvents([ev(1, 'Anna'), ev(2, 'Bruno')])], [[1, 1990]]);
});

test('Beziehungen: «Annas» nennt das Ziel Anna, die Beschreibung bleibt an der Kante', () => {
  const f = [
    { id: 'f1', name: 'Carla', beziehungen: [
      { figur_id: 'f2', typ: 'freund', beschreibung: 'Annas Vertraute, seit Bruno fort ist.' },
      { figur_id: 'f3', typ: 'bekannt' },
    ] },
    { id: 'f2', name: 'Anna' }, { id: 'f3', name: 'Bruno' },
  ];
  assert.deepEqual(validateBeziehungenDescriptions(f), { moved: 0, suspicious: 0 });
  assert.equal(f[0].beziehungen[0].beschreibung, 'Annas Vertraute, seit Bruno fort ist.');
});

test('Rückblick: «Hans’ Haus» nennt Hans', async () => {
  assert.deepEqual([...await findTermDays(['Hans'], [{ datum: '2026-01-01', text: 'Bei Hans’ Haus.' }])], ['2026-01-01']);
});
