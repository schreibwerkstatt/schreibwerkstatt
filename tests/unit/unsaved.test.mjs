// Ungespeicherte Eingaben (public/js/unsaved.js): was vor einem Wechsel
// innerhalb der App gespeichert, gefragt oder aufgehalten wird.
import test from 'node:test';
import assert from 'node:assert/strict';

const { registerUnsaved, hasUnsaved, unsavedBlocks, settleUnsaved, afterUnsaved, draftTracker } =
  await import('../../public/js/unsaved.js');

// Antworten auf die Rückfragen der Reihe nach; gefragt ohne Antwort = Fehler.
function dialogs(...answers) {
  const asked = [];
  globalThis.window = { __app: {
    t: (k) => k,
    appConfirm: async (o) => {
      asked.push(o.message);
      assert.ok(answers.length, `unerwartete Rückfrage ${o.message}`);
      return answers.shift();
    },
  } };
  return asked;
}

function form(t, opts = {}) {
  const f = { dirty: true, saved: 0, cancelled: 0 };
  const off = registerUnsaved({
    dirty: () => f.dirty,
    save: async () => { f.saved++; f.dirty = false; },
    cancel: () => { f.cancelled++; f.dirty = false; },
    ...opts,
  });
  t.after(off);
  return f;
}

test('nichts offen: kein Wechsel wird verzögert', async (t) => {
  dialogs();
  const f = form(t);
  f.dirty = false;
  assert.equal(unsavedBlocks(), false);
  assert.equal(await settleUnsaved(), true);
  assert.equal(f.saved, 0);
});

test('Inline-Edit: ein Wechsel speichert ohne Rückfrage', async (t) => {
  dialogs();
  const f = form(t);
  assert.equal(await settleUnsaved(), true);
  assert.deepEqual([f.saved, f.cancelled], [1, 0]);
});

test('ask: Speichern / Verwerfen / Esc bleibt und behält die Eingabe', async (t) => {
  for (const [answer, ok, saved, cancelled, dirty] of [
    [true, true, 1, 0, false], [false, true, 0, 1, false], [null, false, 0, 0, true],
  ]) {
    const asked = dialogs(answer);
    const f = { dirty: true, saved: 0, cancelled: 0 };
    const off = registerUnsaved({ ask: true, dirty: () => f.dirty,
      save: () => { f.saved++; f.dirty = false; }, cancel: () => { f.cancelled++; f.dirty = false; } });
    assert.equal(await settleUnsaved(), ok);
    assert.deepEqual([f.saved, f.cancelled, f.dirty], [saved, cancelled, dirty]);
    assert.deepEqual(asked, ['unsaved.ask']);
    off();
  }
});

test('Speichern scheitert (Fehler oder ungültig): Hier bleiben verliert nichts', async (t) => {
  for (const save of [async () => { throw new Error('offline'); }, async () => {}]) {
    const asked = dialogs(false);
    const f = { dirty: true };
    const err = console.error; console.error = () => {};
    const off = registerUnsaved({ dirty: () => f.dirty, save, cancel: () => { f.dirty = false; } });
    try { assert.equal(await settleUnsaved(), false); } finally { console.error = err; off(); }
    assert.equal(f.dirty, true);
    assert.deepEqual(asked, ['unsaved.saveFailed']);
  }
});

test('ohne save: nur Verwerfen oder Bleiben', async (t) => {
  const asked = dialogs(null, true);
  const f = form(t, { save: undefined });
  assert.equal(await settleUnsaved(), false);
  assert.equal(await settleUnsaved(), true);
  assert.equal(f.cancelled, 1);
  assert.deepEqual(asked, ['unsaved.leave', 'unsaved.leave']);
});

test('keep: blockiert erst den Wechsel, der die Eingabe löscht', async (t) => {
  dialogs(true);
  form(t, { keep: true, save: undefined });
  assert.equal(unsavedBlocks(), false);
  assert.equal(hasUnsaved(), true, 'Neuladen warnt trotzdem');
  assert.equal(unsavedBlocks({ reset: true }), true);
  assert.equal(await settleUnsaved({ reset: true }), true);
});

test('own: zählt beim Neuladen, nie beim Wechsel innerhalb der App', (t) => {
  form(t, { own: true });
  assert.equal(hasUnsaved(), true);
  assert.equal(unsavedBlocks({ reset: true }), false);
});

test('laufendes Speichern wird abgewartet, nicht verdoppelt', async (t) => {
  dialogs();
  let busy = true;
  const f = form(t, { busy: () => busy });
  setTimeout(() => { busy = false; f.dirty = false; }, 60);
  assert.equal(await settleUnsaved(), true);
  assert.equal(f.saved, 0);
});

test('zwei Wechsel zugleich fragen einmal', async (t) => {
  const asked = dialogs(true);
  form(t, { ask: true });
  assert.deepEqual(await Promise.all([settleUnsaved(), settleUnsaved()]), [true, true]);
  assert.equal(asked.length, 1);
});

test('afterUnsaved: sauber sofort, offen erst nach der Klärung, abgelehnt gar nicht', async (t) => {
  dialogs(null, false);
  const f = form(t, { ask: true });
  let runs = 0;
  await afterUnsaved(() => { runs++; });
  assert.equal(runs, 0);
  await afterUnsaved(() => { runs++; });
  assert.equal(runs, 1);
  assert.equal(f.dirty, false);
  afterUnsaved(() => { runs++; });
  assert.equal(runs, 2, 'synchron');
});

test('eine werfende Quelle sperrt nichts', (t) => {
  t.after(registerUnsaved({ dirty: () => { throw new Error('tote Karte'); } }));
  assert.equal(hasUnsaved(), false);
  assert.equal(unsavedBlocks(), false);
});

test('draftTracker: Ausgangsstand je Datensatz, Zahl und Text gelten gleich', () => {
  const s = { id: null, draft: {} };
  const tr = draftTracker({ key: () => s.id, draft: () => s.draft });
  tr.sync();
  assert.equal(tr.dirty(), false, 'zu');
  s.id = 1; s.draft = { jahr: 1990, name: null }; tr.sync();
  assert.equal(tr.dirty(), false);
  s.draft.jahr = '1990'; s.draft.name = '';
  assert.equal(tr.dirty(), false);
  s.draft.name = 'Anna';
  assert.equal(tr.dirty(), true);
  s.id = 2; s.draft = { jahr: 1, name: 'B' }; tr.sync();
  assert.equal(tr.dirty(), false);
  s.draft.name = 'C'; s.id = null; tr.sync();
  assert.equal(tr.dirty(), false);
});
