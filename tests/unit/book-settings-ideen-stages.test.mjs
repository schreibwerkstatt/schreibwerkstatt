// Bucheinstellungen → «Status & Ziele»: Stufen des Ideen-Boards
// (public/js/book/book-settings/ideen-stages.js, docs/ideen-board.md „Stufen pro
// Buch"). Eigener Schreibpfad PUT /ideen/stages über den Kopf-Knopf; danach
// erfährt die offene Ideen-Karte den neuen Stand.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const events = [];
let sent = null;
globalThis.window = { __app: { t: (k) => k }, dispatchEvent: (e) => { events.push(e); return true; } };
globalThis.Alpine = globalThis.window.Alpine = { store: () => ({ selectedBookId: '7' }) };
globalThis.CustomEvent ??= class { constructor(type, o) { this.type = type; this.detail = o?.detail; } };
globalThis.fetch = async (url, opts) => {
  sent = { url: String(url), method: opts?.method, body: JSON.parse(opts?.body) };
  return new Response(JSON.stringify({ stages: ['offen', ...sent.body.stages, 'erledigt'] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const { ideenStagesMethods } = await import('../../public/js/book/book-settings/ideen-stages.js');
const { savePathMethods, SAVE_PATHS } = await import('../../public/js/book/book-settings/save-paths.js');

const card = () => ({ ...savePathMethods, ...ideenStagesMethods,
  _formBookId: '7', _saveBaseline: {}, _flashTimers: {}, _flash() {}, bookIdeenStages: {} });

test('Pfad «ideen» steht in SAVE_PATHS', () => {
  assert.ok(SAVE_PATHS.some(p => p.key === 'ideen' && p.save === 'saveIdeenStages'));
});

test('Laden: nie eingestellt = alle Stufen an, frisch geladen ist nichts ungespeichert', () => {
  const c = card();
  c._applyIdeenStages({ ideen_stages: null });
  assert.deepEqual(c.bookIdeenStages, { in_arbeit: true, verworfen: true });
  assert.equal(c._isDirty('ideen'), false);
  c.bookIdeenStages.verworfen = false;
  assert.equal(c._isDirty('ideen'), true);
});

test('Speichern: schreibt nur die zuschaltbaren Stufen und meldet den gespeicherten Stand', async () => {
  const c = card();
  c._applyIdeenStages({ ideen_stages: ['offen', 'in_arbeit', 'erledigt', 'verworfen'] });
  c.bookIdeenStages.verworfen = false;
  assert.equal(await c.saveIdeenStages('7'), true);
  assert.equal(sent.method, 'PUT');
  assert.match(sent.url, /\/ideen\/stages$/);
  assert.deepEqual(sent.body, { book_id: '7', stages: ['in_arbeit'] });
  assert.equal(c._isDirty('ideen'), false);
  assert.equal(events.at(-1).type, 'ideen:stages-changed');
  assert.deepEqual(events.at(-1).detail, { bookId: '7', stages: ['offen', 'in_arbeit', 'erledigt'] });
});

test('Speichern ohne geladenen Stand schreibt nichts', async () => {
  sent = null;
  assert.equal(await card().saveIdeenStages('7'), false);
  assert.equal(sent, null);
});
