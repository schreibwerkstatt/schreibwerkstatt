// editor/draft-idb.js: ein blockiertes Öffnen (ein alter Tab hält eine ältere
// Version) lehnt sofort ab, damit Writes nicht hängen. Gelingt das Öffnen
// danach doch noch, darf diese Verbindung nicht offen liegen bleiben — der
// nächste Zugriff öffnet ohnehin eine eigene, und die verwaiste hielte jedes
// spätere Upgrade auf.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let closed = 0;
let req;
globalThis.indexedDB = {
  open() {
    req = { result: { close() { closed++; }, objectStoreNames: { contains: () => true } } };
    return req;
  },
};

const { draftIdb } = await import('../../public/js/editor/draft-idb.js');

test('blockiertes Öffnen → Ablehnung; spätes success schliesst die verwaiste Verbindung', async () => {
  const p = draftIdb.get('k');
  await new Promise((r) => setTimeout(r, 0));
  req.onblocked();
  await assert.rejects(p, /blocked/);
  req.onsuccess();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(closed, 1);
  assert.equal(draftIdb.usable(), true, 'blockiert ist kein Sitzungs-Bann');
});
