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

test('ß und ss: «Strauß» im Katalog trifft «Strauss» im Text und umgekehrt, genau einmal', () => {
  const { nameMatcher, senderMatcher, figurePatterns } = require('../../lib/figure-name-patterns');
  for (const [name, text] of [['Strauß', 'Da kam Strauss. Strauss’ Hut lag da. Straussberg.'], ['Strauss', 'Da kam Strauß. Strauß’ Hut lag da. Straußberg.']]) {
    const figs = [{ id: 7, name: `Eva ${name}`, kurzname: name, weitere_namen: null }];
    assert.deepEqual(computeFigureMentions(text, figs), [{ figure_id: 7, count: 2, first_offset: 7 }], name);
    assert.deepEqual(figuresInText(text, buildNameIndex([{ id: 7, patterns: figurePatterns(figs[0]) }])), [7], name);
    assert.deepEqual([...mentionedFigureIds(text, figs)], [7], name);
    assert.ok(nameMatcher([name])(text), name);
    assert.ok(senderMatcher([name])(text.slice(7, 14)), name);
  }
  // Beide Schreibungen an einer Figur sind ein Muster, keine zwei Nennungen.
  assert.equal(buildFigureNamePatterns('Strauß', 'Strauss').length, 1);
});

test('ß und ss: die andere Länge macht aus dem Namen keinen Genitiv', () => {
  // Ausserhalb ihrer Kapitel zählt ein Name vor einem weiteren Namen nicht — ausser im Genitiv.
  const figs = (name) => [{ id: 1, name, kurzname: null, weitere_namen: null, kapitel: '[5]' }];
  const zahl = (text, name) => computeFigureMentions(text, figs(name), { chapterIds: [9] }).length;
  assert.equal(zahl('Da kam Strauss Meier.', 'Strauß'), 0);
  assert.equal(zahl('Da lag Strauß’ Klavier.', 'Strauss'), 1);
});
