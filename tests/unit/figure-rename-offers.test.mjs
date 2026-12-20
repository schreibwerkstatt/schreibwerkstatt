// Figurenkarte nach dem Umbenennen (book/figuren-pflege.js#figurRenameOffers):
// je geändertem Name/Kurzname ein Angebot «Auch im Text ersetzen» (alt → neu),
// längster alter Name zuerst — sonst ersetzte «Anna» → «Lena» das «Anna» in
// «Anna Berg», bevor dessen eigenes Paar läuft.

import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || { addEventListener() {}, __app: null };
const { figurRenameOffers } = await import('../../public/js/book/figuren-pflege.js');

test('Name und Kurzname geändert: zwei Paare, längster alter Name zuerst', () => {
  assert.deepEqual(
    figurRenameOffers({ name: 'Anna Berg', kurzname: 'Anna' }, { kurzname: 'Lena', name: 'Lena Berg' }),
    [{ old: 'Anna Berg', new: 'Lena Berg' }, { old: 'Anna', new: 'Lena' }],
  );
});

test('kein Angebot ohne alten oder neuen Namen und bei anderen Feldern', () => {
  assert.deepEqual(figurRenameOffers({ name: 'Anna', kurzname: '' }, { kurzname: 'Anni' }), []);
  assert.deepEqual(figurRenameOffers({ name: 'Anna', kurzname: 'Anni' }, { kurzname: '' }), []);
  assert.deepEqual(figurRenameOffers({ name: 'Anna' }, { beruf: 'Ärztin' }), []);
});

test('gleicher alter Wert in Name und Kurzname: ein Angebot', () => {
  assert.deepEqual(
    figurRenameOffers({ name: 'Anna', kurzname: 'Anna' }, { name: 'Lena', kurzname: 'Lena' }),
    [{ old: 'Anna', new: 'Lena' }],
  );
});
