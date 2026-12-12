// Jede Karte aus EXCLUSIVE_CARDS mit `partial` braucht ihren Einhänge-Platz
// `<div id="partial-<name>">` in index.html — der Lazy-Loader
// (app-ui.js#_ensurePartial) sucht ihn per ID und lädt sonst stumm nichts.
// Der Smoke merkt das nicht: die Karte öffnet «ohne Konsolenfehler», sie ist
// bloss nie im DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXCLUSIVE_CARDS } from '../../public/js/cards/feature-registry.js';

const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');

test('jede Karten-Partial hat ihren Platz in index.html', () => {
  const missing = EXCLUSIVE_CARDS
    .filter(c => c.partial)
    .map(c => c.partial)
    .filter(name => !html.includes(`id="partial-${name}"`));
  assert.deepEqual(missing, [], `Platz fehlt in index.html: ${missing.map(n => `<div id="partial-${n}"></div>`).join(', ')}`);
});
