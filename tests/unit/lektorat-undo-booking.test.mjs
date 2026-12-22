// «Korrekturen rückgängig» (public/js/editor/lektorat-undo.js): scheitert das
// Ausbuchen am Lauf, sagt die Statuszeile das — der Text ist zurückgenommen,
// Verlauf und Fehler-Heatmap zählen die Korrekturen aber noch als übernommen.

import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { dispatchEvent() {}, addEventListener() {}, matchMedia() { return { matches: false, addEventListener() {} }; }, location: {} };
globalThis.CustomEvent ??= class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Alpine = { store: () => ({}) };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
import { parseHTML } from 'linkedom';
globalThis.document = parseHTML('<!doctype html><html><body></body></html>').document;

const { lektoratUndoMethods } = await import('../../public/js/editor/lektorat-undo.js');

function makeServer({ patchFails, applied = [{ original: 'a' }], selected = [{ original: 'a' }] }) {
  const s = { patches: 0, bodies: [] };
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.includes('/content/pages/')) return json({ id: 1, updated_at: '2026-12-22T10:00:05.000Z' });
    if (u.endsWith('/details')) return json({ applied_errors_json: applied, selected_errors_json: selected, errors_json: [{ original: 'a' }, { original: 'a' }] });
    if (u.endsWith('/saved')) {
      s.patches++;
      if (opts.body) s.bodies.push(JSON.parse(opts.body));
      return patchFails ? { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => '' } : json({ ok: true });
    }
    return json({});
  };
  return s;
}

function makeApp() {
  return {
    ...lektoratUndoMethods,
    t: (k) => k,
    statusLog: [],
    setStatus(m) { this.statusLog.push(m); },
    currentPage: { id: 1, updated_at: '2026-12-22T10:00:00.000Z' },
    editMode: false,
    saveApplying: null,
    lastCheckId: 9,
    appliedOriginals: ['a'],
    lektoratUndo: {
      pageId: 1, pageName: 'S 1', preHtml: '<p>a</p>', updatedAt: '2026-12-22T10:00:00.000Z',
      checkId: 9, bookedApplied: [{ original: 'a' }], bookedSelected: [{ original: 'a' }], appliedOriginals: ['a'],
    },
  };
}

test('Ausbuchen scheitert → Statuszeile sagt es, nicht nur «zurückgenommen»', async () => {
  const server = makeServer({ patchFails: true });
  const app = makeApp();
  await app.undoLektoratCorrections();
  assert.equal(server.patches, 1, 'PATCH versucht');
  assert.deepEqual(app.statusLog, ['lektorat.undoHistoryFailed']);
});

test('Ausbuchen gelingt → «zurückgenommen»', async () => {
  makeServer({ patchFails: false });
  const app = makeApp();
  await app.undoLektoratCorrections();
  assert.deepEqual(app.statusLog, ['lektorat.undoDone']);
});

// Multimenge: zwei gleichlautende Stellen, die frühere aus einem anderen Save
// gebucht. Rückgängig nimmt nur die eine Annahme dieses Saves zurück.
test('Rückgängig bucht je Befund genau einen Eintrag aus, nicht alle gleichlautenden', async () => {
  const server = makeServer({
    patchFails: false,
    applied: [{ original: 'a', at: '1' }, { original: 'a', at: '2' }],
    selected: [{ original: 'a', at: '1' }, { original: 'a', at: '2' }],
  });
  const app = makeApp();
  await app.undoLektoratCorrections();
  assert.equal(server.bodies.length, 1);
  assert.deepEqual(server.bodies[0].applied_errors_json, [{ original: 'a', at: '1' }]);
  assert.deepEqual(server.bodies[0].selected_errors_json, [{ original: 'a', at: '1' }]);
  assert.equal(server.bodies[0].saved, true, 'Lauf bleibt gebucht');
});
