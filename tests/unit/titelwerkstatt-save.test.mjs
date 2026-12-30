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

// Ein gescheitertes Laden liess leere Felder stehen; ihr Blur speicherte '' und
// löschte den Titel auf dem Server.
test('Ladefehler: Blur speichert nichts, die Zeile zeigt den Fehler', async (t) => {
  const calls = [];
  const c = card(t, () => {});
  c.twOpenId = null;
  c.twPages = { 7: { titel: 'Mein Titel' } };
  globalThis.fetch = async (u, o) => {
    calls.push(o?.method || 'GET');
    return new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } });
  };
  await c.twToggleRow(7);
  assert.equal(c.twRowFailed, true);
  for (const f of ['dachzeile', 'titel', 'lead', 'teaser']) await c.twSaveField(7, f);
  assert.deepEqual(calls, ['GET']);
});

test('Varianten-Antwort einer inzwischen geschlossenen Zeile landet nicht in der offenen', async (t) => {
  const c = card(t, () => {});
  c.twVariants = { titel: [{ id: 1 }] };
  globalThis.fetch = async () => new Response(JSON.stringify({ page_id: 9, varianten: { titel: [{ id: 2 }] } }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
  await c.twPromote(2);
  assert.deepEqual(c.twVariants, { titel: [{ id: 1 }] });
});

// Scheitert das Speichern, darf weder der Zeilenwechsel noch ein Filter den
// getippten Titel wegräumen.
test('Speichern scheitert: der Filter schliesst die Zeile nicht', async (t) => {
  const c = card(t, () => {});
  c.twNewVariant = {};
  c.twFilteredRows = () => [];
  c.twDraft = { titel: 'Getippt' };
  globalThis.fetch = async () => new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } });
  globalThis.window = globalThis.window || {};
  window.__app = { t: (k) => k };
  await c._twCloseHiddenRow();
  assert.equal(c.twOpenId, 7);
  assert.equal(c.twDraft.titel, 'Getippt');
});

test('Zeilenwechsel fragt, solange ein Feld ungespeichert ist', async (t) => {
  const { registerUnsaved } = await import('../../public/js/unsaved.js');
  const c = card(t, () => {});
  c.twNewVariant = {};
  c.twDraft = { titel: 'Getippt' };
  globalThis.fetch = async () => new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } });
  const asked = [];
  globalThis.window = globalThis.window || {};
  window.__app = { t: (k) => k, appConfirm: async (o) => { asked.push(o.message); return false; } };
  t.after(registerUnsaved({ dirty: () => c.twFieldDirty(7, 'titel'), save: () => c.twSaveField(7, 'titel'), cancel: () => c.twDiscardField(7, 'titel') }));
  await c.twToggleRow(8);
  assert.deepEqual(asked, ['unsaved.saveFailed']);
  assert.equal(c.twOpenId, 7);
  assert.equal(c.twDraft.titel, 'Getippt');
});

// Der Filter hat die Zeile ausgeblendet: ihr Element samt x-unsaved ist weg, die
// Karte selbst meldet den Entwurf.
test('ausgeblendete Zeile mit angefangener Variante: der Wechsel fragt', async (t) => {
  const { registerUnsaved } = await import('../../public/js/unsaved.js');
  const c = card(t, () => {});
  c.twDraft = {};
  c.twNewVariant = { titel: 'Mein Einfall' };
  c.twFilteredRows = () => [{ id: 8 }];
  const asked = [];
  let answer = null;
  globalThis.window = globalThis.window || {};
  window.__app = { t: (k) => k, appConfirm: async (o) => { asked.push(o.message); return answer; } };
  t.after(registerUnsaved(c.twHiddenDraftSource()));
  await c.twToggleRow(8);
  assert.deepEqual(asked, ['unsaved.ask']);
  assert.equal(c.twOpenId, 7);
  assert.deepEqual(c.twNewVariant, { titel: 'Mein Einfall' });
  const posts = [];
  globalThis.fetch = async (u, o) => {
    posts.push(`${o?.method || 'GET'} ${u}`);
    return new Response(JSON.stringify({ varianten: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  c._twSetVariants = () => {};
  answer = true;
  await c.twToggleRow(8);
  assert.equal(posts[0], 'POST /headline/page/7/variants', 'gespeichert, dann gewechselt');
  assert.equal(c.twOpenId, 8);
  c.twNewVariant = { titel: 'sichtbar' };
  assert.equal(c.twHiddenDraftSource().dirty(), false, 'sichtbare Zeile: meldet das Feld selbst');
});
