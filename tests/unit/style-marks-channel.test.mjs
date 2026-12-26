// Abgrenzung Stilmarke ↔ LanguageTool im Notebook-Editor: die Linie unter dem
// Wort gehört LanguageTool (Welle), Stilmarken sind Flächen. Unterstreichen
// beide, ist im Text nicht mehr zu erkennen, was Fehler und was Hinweis ist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = (p) => readFileSync(new URL(`../../public/css/${p}`, import.meta.url), 'utf8');
const rules = (src, prefix) => [...src.matchAll(new RegExp(`::highlight\\((${prefix}[\\w-]*)\\)\\s*\\{([^}]*)\\}`, 'g'))]
  .map(([, name, body]) => ({ name, body }));

test('Stilmarken: jede Ebene ist eine Fläche ohne Linie', () => {
  const found = rules(css('editor/notebook/style-marks.css'), 'style-');
  assert.deepEqual(found.map(r => r.name).sort(),
    ['style-filler', 'style-long', 'style-repeat', 'style-repeat-far', 'style-repeat-other', 'style-weak']);
  for (const { name, body } of found) {
    assert.match(body, /background-color:/, name);
    assert.doesNotMatch(body, /text-decoration|text-underline/, name);
  }
});

test('LanguageTool: jede Ebene ist eine Welle ohne Fläche', () => {
  const found = rules(css('editor/spellcheck.css'), 'lt-');
  assert.equal(found.length, 3);
  for (const { name, body } of found) {
    assert.match(body, /underline wavy/, name);
    assert.doesNotMatch(body, /background/, name);
  }
});
