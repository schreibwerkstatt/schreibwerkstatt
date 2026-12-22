// Offline vorgemerkte Abschnitte/Namen (repo/structure-queue.js) liegen beim
// Voll-Load ab dem ERSTEN Baum-Render ueber dem Server-Baum.
//
// WARUM: die Warteschlange liegt in IndexedDB und ist beim Kaltstart erst nach
// einem Lesevorgang bereit. Baute `loadPages` den Baum vor dem Warten auf, gab
// es einen Render ohne die offline angelegten Abschnitte — sie verschwanden
// kurz und tauchten wieder auf. Der leise Nachzug (tree/catchup.js) wartet
// darum vor dem Aufbau; der Voll-Load muss dasselbe tun.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initStructureQueue } from '../../public/js/repo/structure-queue.js';
import { contentRepo } from '../../public/js/repo/content.js';
import { makeLoadCtx, serverTree, stubFetch } from './_helpers/tree-load-ctx.mjs';

const tick = () => new Promise(r => setImmediate(r));

test('loadPages baut den Baum erst, wenn die Offline-Warteschlange bereit ist', async () => {
  // Node kennt BroadcastChannel; ein offener Kanal der Warteschlange hielte den
  // Testprozess am Leben. Tab-Abgleich spielt hier keine Rolle.
  const prevChannel = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = undefined;
  let releaseQueue;
  const pending = new Promise(r => { releaseQueue = r; });
  initStructureQueue({ usable: () => true, getAll: () => pending, put: async () => {}, del: async () => {} });

  const ctx = makeLoadCtx({ treeBookId: '3' });
  const prevTree = contentRepo.bookTree;
  contentRepo.bookTree = async () => serverTree([{ id: 1, updated_at: 'a' }]);
  const restore = stubFetch();
  try {
    const run = ctx.loadPages({});
    for (let i = 0; i < 5; i++) await tick();
    assert.ok(!ctx.calls.includes('build'),
      'Baum gebaut, bevor die Warteschlange bereit war → Render ohne Offline-Abschnitte.');
    releaseQueue([]);
    await run;
    const b = ctx.calls.indexOf('build');
    const o = ctx.calls.indexOf('overlay');
    assert.ok(b >= 0 && o > b, 'Aufbau und Overlay muessen beide laufen, Overlay nach dem Aufbau.');
  } finally {
    contentRepo.bookTree = prevTree;
    restore();
    initStructureQueue({ usable: () => false });
    globalThis.BroadcastChannel = prevChannel;
  }
});
