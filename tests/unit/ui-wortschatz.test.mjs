// Gleiche Aktion, gleiches Wort: die Locale-Texte gegen das Verzeichnis der
// Verben und Objekte (scripts/ui-wortschatz.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const w = require('../../scripts/ui-wortschatz.js');
const { de, en } = w.ladeTexte(ROOT);
const hinweise = (d, e) => w.pruefe({ 'x.probe': d }, { 'x.probe': e }).map((v) => v.hinweis);

test('Locale-Texte halten sich an den Wortschatz', () => {
  const v = w.pruefe(de, en).map((x) => `${x.key}: ${x.text.slice(0, 120)} → ${x.hinweis}`);
  assert.deepEqual(v, [], 'Text angleichen oder scripts/ui-wortschatz.js ergänzen (Verb/Objekt mit Abgrenzung, Ausnahme mit Grund)');
});

test('jede Ausnahme nimmt noch etwas aus und nennt einen Grund', () => {
  assert.deepEqual(w.toteAusnahmen(de, en).map((a) => String(a.key)), []);
  assert.ok(w.AUSNAHMEN.every((a) => a.grund));
});

test('docs/ui-wortschatz.md ist aus dem Verzeichnis erzeugt', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, w.DOC), 'utf8'), w.alsDoc(), 'npm run wortschatz:doc');
});

test('kein Verb ist zugleich Eintrag und Synonym oder doppelt geführt', () => {
  const verben = w.VERBEN.filter((v) => v.de).map((v) => v.de);
  const synonyme = w.VERBEN.flatMap((v) => v.statt || []);
  assert.equal(new Set(verben).size, verben.length);
  assert.deepEqual(synonyme.filter((s) => verben.includes(s) || w.EINZELVERBEN.includes(s)), []);
  assert.deepEqual(w.EINZELVERBEN.filter((s) => verben.includes(s)), []);
});

for (const [name, d, e, erwartet] of [
  ['Synonym', 'Bericht generieren', 'Generate report', /«erstellen» statt «generieren»/],
  ['englisches Verb', 'Figur löschen', 'Remove character', /englisch mit Delete/],
  ['unbekanntes Verb', 'Figur verzwirbeln', 'Twirl character', /«verzwirbeln» steht nicht/],
  ['zeigen ohne Ort', 'Details zeigen', 'Show details', /nur mit Ort/],
  ['Objekt deutsch', 'Alle Orte', 'All locations', /«Schauplatz» statt «Orte»/],
  ['Objekt englisch', 'Neues Fundstück', 'New finding', /«item» statt «finding»/],
  ['US-Schreibung', 'Farbe', 'Color', /«colour»/],
  ['Ich-Form', 'Speichere …', 'Saving…', /Ich-Form/],
]) {
  test(`meldet: ${name}`, () => {
    assert.ok(hinweise(d, e).some((h) => erwartet.test(h)), JSON.stringify(hinweise(d, e)));
  });
}

test('lässt durch: korrekte Beschriftungen', () => {
  assert.deepEqual(hinweise('Figur löschen', 'Delete character'), []);
  assert.deepEqual(hinweise('Im Text zeigen', 'Show in text'), []);
  assert.deepEqual(hinweise('{n} Fundstücke', '{findings} items'), []);
});

test('Lektorats-Befund «weltfakt» heisst wie die Karte: Buchfakt', () => {
  assert.equal(de['finding.weltfakt'], 'Buchfakt');
  assert.equal(en['finding.weltfakt'], 'Book fact');
});
