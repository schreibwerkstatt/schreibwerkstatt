// Prompts und Server-Texte sagen «Buchfakt», nie «Welt-Fakt»: das Modell übernimmt das Wort
// in Erklärungen und Antworten, und die Oberfläche kennt nur «Buchfakten». Kommentare,
// Bezeichner und der Typ-Schlüssel `weltfakt` sind frei.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const files = ['public/js/prompts', 'routes'].flatMap((dir) =>
  fs.readdirSync(path.join(ROOT, dir), { recursive: true })
    .filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f)));

test('kein «Welt-Fakt» ausserhalb von Kommentaren', () => {
  const treffer = [];
  for (const f of files) {
    fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(?:\/\/|\/?\*)/.test(line)) return;
      const code = line.replace(/\s\/\/ .*$/, '');
      if (/Welt-Fakt|\bWeltfakt(?:en)?\b|\bworld facts?\b/.test(code)) treffer.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(treffer, []);
});
