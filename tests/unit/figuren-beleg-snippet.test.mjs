// Sprung zu einem Beleg der Figuren-Karte landet an der Textstelle, nicht am
// Abschnittsanfang: steht neben einer Abschnitts-Referenz (`x-entity-ref`, Typ
// `seite`) das Zitat des Belegs, gibt die Referenz es als `snippet` mit
// (public/js/entity-ref.js → gotoPageById(…, { snippet })). Ohne snippet springt
// der Klick an den Anfang eines womöglich langen Abschnitts, und der Autor sucht
// die zitierte Stelle von Hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const PARTIALS = join(ROOT, 'public/partials');
// Wie weit über der Referenz das Zitat stehen darf (gleicher Beleg-Block).
const WINDOW = 6;

test('Abschnitts-Referenz neben einem Beleg-Zitat trägt das Zitat als snippet', () => {
  const missing = [];
  let seen = 0;
  for (const name of readdirSync(PARTIALS).filter(n => /^figuren.*\.html$/.test(n))) {
    const lines = readFileSync(join(PARTIALS, name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const m = /x-entity-ref="(\{\s*type:\s*'seite'[^"]*)"/.exec(line);
      if (!m) return;
      // Ein Zitat gehört zur nächsten Referenz: eine weitere dahinter (z. B. «gilt bis»)
      // zeigt auf einen anderen Abschnitt, in dem es nicht steht.
      const vorher = lines.slice(Math.max(0, i - WINDOW), i);
      const umfeld = vorher.slice(vorher.findLastIndex(l => l.includes('x-entity-ref=')) + 1).join('\n');
      const zitat = /([\w.()]+)\.zitat\b/.exec(umfeld);
      if (!zitat) return;
      seen++;
      if (!/\bsnippet:/.test(m[1])) missing.push(`${name}:${i + 1} (${zitat[0]})`);
    });
  }
  assert.ok(seen >= 4, `Scanner findet die Beleg-Referenzen nicht mehr (${seen})`);
  assert.deepEqual(missing, []);
});
