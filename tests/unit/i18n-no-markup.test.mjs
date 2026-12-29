// Geprueft wird: Locale-Texte tragen kein <br>. Sie werden als reiner Text gesetzt
// (x-text, textContent) — ein Umbruch-Tag stuende sonst woertlich im UI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const l of ['de', 'en']) {
  test(`${l}.json: kein <br> in Texten`, () => {
    const texte = JSON.parse(readFileSync(new URL(`../../public/js/i18n/${l}.json`, import.meta.url), 'utf8'));
    assert.deepEqual(Object.keys(texte).filter(k => /<br\s*\/?>/i.test(texte[k])), []);
  });
}
