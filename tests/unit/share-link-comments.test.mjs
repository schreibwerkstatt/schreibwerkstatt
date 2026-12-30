// Sprung zu den Kommentaren eines Abschnitts (public/js/cards/share-link-comments.js):
// das Ereignis an die Leiste geht nur raus, wenn der Abschnitt wirklich offen ist.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const events = [];
globalThis.dispatchEvent = (e) => { events.push([e.type, e.detail]); return true; };
const { openPageComments, openShareLinkComments } = await import('../../public/js/cards/share-link-comments.js');
const tick = () => new Promise(r => setTimeout(r, 5));

function app({ current = 1, editMode = false, moves = true } = {}) {
  const status = [];
  return {
    status, currentPage: { id: current }, editMode,
    t: k => k, setStatus: (m) => status.push(m),
    async gotoPageById(id) { if (moves) { this.currentPage = { id }; this.editMode = false; } },
  };
}
test.beforeEach(() => { events.length = 0; });

test('Abschnitt offen: Leiste bekommt den Sprung', async () => {
  assert.deepEqual(await openPageComments(app(), 7), { ok: true });
  await tick();
  assert.deepEqual(events, [['comments-rail:goto', { token: '*' }]]);
});

test('Wechsel abgebrochen (ungespeicherte Änderungen): kein Sprung und kein Erfolg', async () => {
  assert.deepEqual(await openPageComments(app({ moves: false }), 7), { ok: false });
  await tick();
  assert.deepEqual(events, []);
});

test('Abschnitt wird gerade bearbeitet: Hinweis statt stiller Vormerkung', async () => {
  const a = app({ current: 7, editMode: true, moves: false });
  assert.deepEqual(await openPageComments(a, 7), { ok: false });
  await tick();
  assert.deepEqual(events, []);
  assert.deepEqual(a.status, ['share.comments.editingHint']);
});

test('Bucheditor geht nicht auf: kein Sprung und kein Erfolg', async () => {
  const a = { showBookEditorCard: false, toggleBookEditorCard: async () => false, t: k => k };
  assert.deepEqual(await openShareLinkComments(a, { kind: 'book', token: 't' }), { ok: false });
  assert.deepEqual(events, []);
});
