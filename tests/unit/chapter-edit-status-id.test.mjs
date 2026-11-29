// Bearbeitungsstand je Kapitel: die Rueckfrage «n abweichende Staende
// ueberschreiben?» haengt daran, dass das Kapitel im Baum gefunden wird — auch
// wenn die ID als String kommt (Karten-State) statt als Zahl (Baum-Item).

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import { treeEditStatusMethods } from '../../public/js/book/tree/edit-status.js';

test('setChapterEditStatus: String-ID findet das Kapitel und fragt bei abweichenden Staenden', async () => {
  let asked = 0;
  const host = {
    ...treeEditStatusMethods,
    canEdit: () => true,
    t: (k) => k,
    editStatusLabel: (s) => s,
    appConfirm: async () => { asked++; return false; },
    $store: {
      nav: { tree: [{ type: 'chapter', id: 5, solo: false, parent_id: null, pages: [{ id: 50 }, { id: 51 }] }] },
      badges: { editStatus: { 50: { status: 'entwurf' }, 51: { status: 'final' } }, editStatusChain: ['entwurf', 'final'] },
    },
  };
  await host.setChapterEditStatus('5', 'final');
  assert.equal(asked, 1);
});
