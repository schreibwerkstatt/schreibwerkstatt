// Namensteile einer Figur: eine Regel für die Figuren-Verlinkung des Notebook-
// Editors (Browser) und den Erwähnungs-Index des Servers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { figureNameParts, figureForenamePhrase, isNameParticle } = await import('../../public/js/shared/figure-name-parts.js');
const { buildFigureAliases } = await import('../../public/js/editor/notebook/entities.js');
const { buildFigureNamePatterns } = require('../../lib/figure-name-patterns.js');

test('figureNameParts: Anrede, Titel mit Punkt und Partikel sind keine Namensteile', () => {
  assert.deepEqual(figureNameParts('Frau Meier'), ['Meier']);
  assert.deepEqual(figureNameParts('Dr. Hans von Arx'), ['Hans', 'Arx']);
  assert.deepEqual(figureNameParts('Anna Maria Schmidt'), ['Anna', 'Maria', 'Schmidt']);
  assert.deepEqual(figureNameParts('Lea'), [], 'einteiliger Name: schon als Ganzes ein Muster');
  assert.ok(isNameParticle('Dr.') && isNameParticle('dr') && isNameParticle('Prof.'));
});

test('figureForenamePhrase: nur eine zusammenhängende Vornamenfolge ohne Anrede', () => {
  assert.equal(figureForenamePhrase('Anna Maria Schmidt'), 'Anna Maria');
  assert.equal(figureForenamePhrase('Dr. Hans von Arx'), null);
  assert.equal(figureForenamePhrase('Lea Brunner'), null);
});

test('Browser-Aliasse: «Frau Meier» verlinkt nicht jedes «Frau»', () => {
  assert.deepEqual(buildFigureAliases({ name: 'Frau Meier' }), ['Frau Meier', 'Meier']);
  assert.deepEqual(buildFigureAliases({ name: 'Dr. Hans von Arx' }), ['Dr. Hans von Arx', 'Arx', 'Hans']);
  assert.deepEqual(buildFigureAliases({ name: 'Professor' }), ['Professor'], 'ganzer Name darf eine Anrede sein');
});

test('Browser und Server kennen dieselben Namensteile', () => {
  const figures = [
    { name: 'Frau Meier' }, { name: 'Dr. Hans von Arx' }, { name: 'Anna Maria Schmidt', kurzname: 'Annemie' },
    { name: 'Lea Brunner', kurzname: 'Lea B.' }, { name: 'Man Ray' },
  ];
  for (const f of figures) {
    const browser = new Set(buildFigureAliases(f).filter(a => !a.includes(' ') || a === f.name || a === f.kurzname)
      .map(a => a.toLowerCase()));
    const server = new Set(buildFigureNamePatterns(f.name, f.kurzname).map(p => p.text.toLowerCase()));
    assert.deepEqual([...browser].sort(), [...server].sort(), f.name);
  }
});

test('Figur ohne Eigennamen: Editor verlinkt nur die ganze Umschreibung', () => {
  assert.deepEqual(buildFigureAliases({ name: 'Kellnerin im Rumpel', kurzname: 'Kellnerin' }), ['Kellnerin im Rumpel']);
  // Die Angabe der Analyse geht der Ableitung vor.
  assert.deepEqual(buildFigureAliases({ name: 'Bruno Kaiser', kurzname: 'Bruno', namenlos: true }), ['Bruno Kaiser']);
  assert.ok(buildFigureAliases({ name: 'Rosa im Hof', namenlos: false }).includes('Rosa'));
});
