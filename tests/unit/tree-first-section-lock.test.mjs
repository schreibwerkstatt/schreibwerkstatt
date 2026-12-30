// Erster Abschnitt eines leeren Kapitels: Doppelklick (Baumzeile, «Nächste
// Schritte») legt ihn einmal an.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { treeStructureMethods } = await import('../../public/js/book/tree/structure.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

test('_createFirstSection: zweiter Aufruf während des ersten legt nichts an', async () => {
  const real = contentRepo.createPage;
  let n = 0, release;
  contentRepo.createPage = () => { n++; return new Promise(r => { release = () => r({ id: n }); }); };
  try {
    const app = { ...treeStructureMethods, canEdit: () => true, _findTreeChapter: () => ({ id: 4 }), _insertCreatedPageIntoTree: (_i, p) => p, openNewSectionForWriting: async () => {} };
    const a = app._createFirstSection({ id: 4, name: 'K' });
    const b = app._createFirstSection({ id: '4', name: 'K' });
    assert.equal(n, 1);
    release();
    await Promise.all([a, b]);
    app._createFirstSection({ id: 4, name: 'K' });
    assert.equal(n, 2, 'danach wieder frei');
    release();
  } finally { contentRepo.createPage = real; }
});
