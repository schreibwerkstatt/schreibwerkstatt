// Titel-Werkstatt: die Antwort eines Feld-Saves überschreibt nichts, was
// inzwischen weitergetippt wurde.
import test from 'node:test';
import assert from 'node:assert/strict';

const { titelwerkstattMethods } = await import('../../public/js/book/titelwerkstatt.js');

function card(t, whileSaving) {
  const c = { twOpenId: 7, twRowLoading: false, twPages: {}, twSaving: {}, twError: '', _twRev: 0,
    twDraft: { dachzeile: 'Dach', titel: '', lead: '' } };
  Object.assign(c, titelwerkstattMethods);
  const real = globalThis.fetch;
  globalThis.fetch = async (_u, o) => {
    whileSaving(c);
    return new Response(JSON.stringify({ headline: { ...JSON.parse(o.body) } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = real; });
  return c;
}

test('ein anderes Feld behält die Eingabe und gilt als ungespeichert', async (t) => {
  const c = card(t, (x) => { x.twDraft.lead = 'neuer Lead'; });
  await c.twSaveField(7, 'dachzeile');
  assert.equal(c.twDraft.lead, 'neuer Lead');
  assert.equal(c.twFieldDirty(7, 'lead'), true);
  assert.equal(c.twFieldDirty(7, 'dachzeile'), false);
});

test('dasselbe Feld weitergetippt: die Eingabe steht', async (t) => {
  const c = card(t, (x) => { x.twDraft.dachzeile = 'Dach neu'; });
  await c.twSaveField(7, 'dachzeile');
  assert.equal(c.twDraft.dachzeile, 'Dach neu');
  assert.equal(c.twFieldDirty(7, 'dachzeile'), true);
});

test('inzwischen eine andere Zeile offen: deren Entwurf bleibt', async (t) => {
  const c = card(t, (x) => { x.twOpenId = 8; x.twDraft = { dachzeile: 'andere Zeile' }; });
  await c.twSaveField(7, 'dachzeile');
  assert.equal(c.twDraft.dachzeile, 'andere Zeile');
});
