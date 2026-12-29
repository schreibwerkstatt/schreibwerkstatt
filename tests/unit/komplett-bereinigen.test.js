'use strict';
// Phase 2 «Bereinigen»: Reihenfolge der Regeln und die Fälle, in denen sie zählt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-bereinigen');
const { bereinigeFiguren, REGELN } = require('../../routes/jobs/komplett/phases/figuren/bereinigen');

const kontext = (extra = {}) => ({
  log: { info() {}, warn() {} }, effectiveProvider: 'claude', bookText: '',
  chapterFiguren: [], chapterSzenen: [], chapterAssignments: [], ...extra,
});

test('Reihenfolge der Regeln', () => {
  assert.deepEqual(REGELN.map(r => r.name), [
    'dubletten', 'beziehungs-beschreibungen', 'kopierte-beziehungen', 'beziehungstypen',
    'sozialschicht-votum', 'schluesselzitate', 'nachtrag', 'pseudo-figuren', 'eindeutige-ids',
  ]);
  assert.ok(REGELN.every(r => r.weil), 'jede Regel nennt den Grund für ihren Platz');
});

test('Pseudo-Figur aus einer Szene: nachgetragen, danach verworfen, ihr Name bleibt fürs Log', async () => {
  const name = 'Erzähler (implizit)';
  const szenen = ['K1', 'K2', 'K3'].map(kapitel => ({ kapitel, szenen: [{ titel: 'S', figuren_namen: [name, 'Anna Weber'] }] }));
  const { figuren, namenFuersLog } = await bereinigeFiguren(
    [{ id: 'fig_1', name: 'Anna Weber', beziehungen: [] }, { id: 'fig_2', name, beziehungen: [] }],
    kontext({ chapterSzenen: szenen }));
  assert.deepEqual(figuren.map(f => f.name), ['Anna Weber']);
  assert.ok(namenFuersLog.some(f => f.name === name));
});

test('Sozialschicht-Votum läuft nur bei lokalen Modellen', async () => {
  const chapterFiguren = ['arbeiterschicht', 'arbeiterschicht', 'elite'].map((sozialschicht, i) => (
    { kapitel: `K${i + 1}`, figuren: [{ name: 'Anna Weber', sozialschicht }] }));
  const lauf = async (effectiveProvider) => (await bereinigeFiguren(
    [{ id: 'fig_1', name: 'Anna Weber', sozialschicht: 'elite', beziehungen: [] }],
    kontext({ chapterFiguren, effectiveProvider }))).figuren[0].sozialschicht;
  assert.equal(await lauf('claude'), 'elite');
  assert.equal(await lauf('ollama'), 'arbeiterschicht');
});

test('doppelte ids sind am Ende eindeutig', async () => {
  const { figuren } = await bereinigeFiguren(
    [{ id: 'fig_1', name: 'Anna Weber', beziehungen: [] }, { id: 'fig_1', name: 'Kurt Moser', beziehungen: [] }], kontext());
  assert.equal(new Set(figuren.map(f => f.id)).size, 2);
});
