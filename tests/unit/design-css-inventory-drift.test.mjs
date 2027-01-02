// Wozu eine CSS-Datei da ist, sagt ihr Kopfkommentar (docs/design/css-inventar.md);
// das ersetzt eine Liste in der Doku nur, solange jede Datei einen hat.
//
// Geprueft wird: jede Datei in public/css traegt den Kommentar am Anfang und ist
// irgendwo eingebunden (Seite, @import oder Nachladen per JS), sonst wirkt sie nicht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PUBLIC_DIR, cssSources, rel, walk } from './_helpers/scan.mjs';

test('jede CSS-Datei sagt am Anfang, wozu sie da ist', () => {
  const bad = cssSources().filter((s) => !/^\s*(@layer[^{;]*[{;]\s*)?\/\*/.test(s.raw)).map((s) => s.rel);
  assert.deepEqual(bad, [], 'Kopfkommentar mit dem Zweck ergaenzen');
});

test('jede CSS-Datei ist eingebunden', () => {
  // sw-manifest.js listet alle Dateien und belegt keine Einbindung.
  const refs = walk(PUBLIC_DIR, { ext: ['.html', '.js', '.css'], skipDirs: ['vendor', 'i18n'] })
    .filter((f) => !f.endsWith('sw-manifest.js'))
    .map((f) => readFileSync(f, 'utf8')
      .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '')).join('\n');
  const bad = cssSources().filter((s) => !refs.includes(`/${s.rel.split('/').pop()}`) && !refs.includes(`"${s.rel.split('/').pop()}"`));
  assert.deepEqual(bad.map((s) => rel(s.file)), [], 'in index.html bzw. der passenden Seite einhaengen');
});
