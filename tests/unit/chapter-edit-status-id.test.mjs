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

const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-01-02T00:00:00.000Z';
const bookHost = (editStatus) => ({
  ...treeEditStatusMethods,
  $store: {
    nav: { pages: [{ id: 50 }, { id: 51 }] },
    badges: { editStatus, editStatusChain: ['entwurf', 'final'] },
  },
});
const fin = (extra = {}) => ({ status: 'final', stale: false, content_updated_at: T1, ...extra });

test('Eigener Save: geaenderter Text wird «seither bearbeitet», Umbenennen nicht', () => {
  const h = bookHost({ 50: fin(), 51: fin() });
  const map = h.$store.badges.editStatus;
  h.noteEditStatusSaved(50, T1);
  h.noteEditStatusSaved(99, T2);
  assert.equal(h.$store.badges.editStatus, map, 'kein neuer Stand → Map bleibt dieselbe (Memos)');
  h.noteEditStatusSaved(50, T2);
  assert.equal(h.pageEditStatus(50).stale, true);
  h.noteEditStatusSaved(51, T2, { textChanged: false });
  assert.deepEqual(h.pageEditStatus(51), fin({ content_updated_at: T2 }));
  h.noteEditStatusSaved(50, '2026-01-03T00:00:00.000Z', { textChanged: false });
  assert.equal(h.pageEditStatus(50).stale, true, 'Umbenennen macht einen ueberholten Stand nicht wieder gueltig');
});

test('Fertiges Buch ueberarbeitet: nicht fertig, bis der Abschnitt erneut markiert ist', () => {
  assert.equal(bookHost({ 50: fin(), 51: fin() })._bookDone(), true);
  assert.equal(bookHost({ 50: fin({ stale: true }), 51: fin() })._bookDone(), false);
});
