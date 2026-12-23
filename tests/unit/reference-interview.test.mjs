// O-Ton übernehmen im Referenz-Slot neben dem Notebook-Editor
// (cards/reference-interview.js#refIvInsert):
//   - der Fehlercode der Route kommt als `e.code` aus fetchJson, nicht als
//     `e.message` — sonst sieht der Autor statt «Sprecher benennen» nur die
//     allgemeine Meldung;
//   - legt die Route eine NEUE Quelle an (`reused: false`), geht
//     `EVT.SOURCES_CHANGED` raus: Quellen-Reiter, Beleg-Picker und Beleg-
//     Popover kennen sie sonst erst nach einem Buchwechsel.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const events = [];
let nextResponse = null;

globalThis.window = {
  __app: { editMode: true, t: (k) => k },
  Alpine: { store: (name) => (name === 'nav' ? { selectedBookId: 7 } : {}) },
  dispatchEvent: (ev) => {
    events.push(ev);
    // Editor-Toolbar quittiert das Einfügen synchron (EVT.EDITOR_OTON_INSERT).
    if (ev.detail?.ack) ev.detail.ack.ok = true;
    return true;
  },
};
globalThis.fetch = async () => nextResponse;

const json = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  clone() { return this; },
});

const { referenceInterviewMethods, referenceInterviewState } =
  await import('../../public/js/cards/reference-interview.js');
const { EVT } = await import('../../public/js/events.js');

function makeCard() {
  return { ...referenceInterviewState(), ...referenceInterviewMethods };
}

beforeEach(() => { events.length = 0; });

test('SPEAKER_UNNAMED → eigene Meldung statt der allgemeinen', async () => {
  nextResponse = json(400, { error_code: 'SPEAKER_UNNAMED' });
  const card = makeCard();
  await card.refIvInsert(3, { id: 11 });
  assert.equal(card.refIvError, 'interview.error.SPEAKER_UNNAMED');
});

test('anderer Fehler → allgemeine Meldung', async () => {
  nextResponse = json(404, { error_code: 'SEGMENT_NOT_FOUND' });
  const card = makeCard();
  await card.refIvInsert(3, { id: 11 });
  assert.equal(card.refIvError, 'interview.error.generic');
});

test('neu angelegte Quelle → SOURCES_CHANGED für das Buch', async () => {
  nextResponse = json(200, { source: { id: 5 }, reused: false, text: 'x', loc: '' });
  const card = makeCard();
  await card.refIvInsert(3, { id: 11 });
  const changed = events.filter(e => e.type === EVT.SOURCES_CHANGED);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].detail.bookId, 7);
  assert.equal(card.refIvError, '');
});

test('wiederverwendete Quelle → kein SOURCES_CHANGED', async () => {
  nextResponse = json(200, { source: { id: 5 }, reused: true, text: 'x', loc: '' });
  const card = makeCard();
  await card.refIvInsert(3, { id: 11 });
  assert.equal(events.filter(e => e.type === EVT.SOURCES_CHANGED).length, 0);
});
