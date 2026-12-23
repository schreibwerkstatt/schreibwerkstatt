'use strict';
// Namenstreffer müssen wie ein Name geschrieben sein: «Anna Weiss» wird in «Ich weiss
// es» nicht genannt, «Tom Lange» nicht in «es dauerte lange». Eine Regel für
// Erwähnungs-Index, Alters-Scan und Figuren-Erkennung des Abschnitts-Chats.

const test = require('node:test');
const assert = require('node:assert/strict');

const { computeFigureMentions } = require('../../lib/figure-mentions');
const { buildFigureNamePatterns } = require('../../lib/figure-name-patterns');
const { buildNameIndex, figuresInText } = require('../../lib/figure-age');
const { mentionedFigureIds } = require('../../routes/jobs/chat/page-chat-figuren');

const FIGS = [
  { id: 1, name: 'Anna Weiss', kurzname: null },
  { id: 2, name: 'Tom Lange', kurzname: null },
];
const LOWER = 'Ich weiss es nicht. Es dauerte lange.';
const UPPER = 'Weiss kam. Lange blieb. ANNA WEISS lachte.';

test('Erwähnungs-Index: kleingeschriebenes Wort ist kein Nachname', () => {
  assert.deepEqual(computeFigureMentions(LOWER, FIGS), []);
  const ids = computeFigureMentions(UPPER, FIGS).map(r => r.figure_id).sort();
  assert.deepEqual(ids, [1, 2]);
});

test('Alters-Scan: kleingeschriebenes Wort ist kein Nachname', () => {
  const idx = buildNameIndex(FIGS.map(f => ({ id: f.id, patterns: buildFigureNamePatterns(f.name, f.kurzname) })));
  assert.deepEqual(figuresInText(LOWER, idx), []);
  assert.deepEqual(figuresInText(UPPER, idx).sort(), [1, 2]);
});

test('Abschnitts-Chat: kleingeschriebenes Wort ist kein Rufname', () => {
  const figs = [{ id: 1, name: 'Tom Lange', kurzname: 'Lange' }];
  assert.equal(mentionedFigureIds('Es dauerte lange.', figs).size, 0);
  assert.deepEqual([...mentionedFigureIds('Lange kam.', figs)], [1]);
});

test('Ein klein geschriebener Name trifft sich selbst', () => {
  assert.deepEqual(computeFigureMentions('Er sah de Vries.', [{ id: 3, name: 'de Vries' }]).map(r => r.figure_id), [3]);
});
