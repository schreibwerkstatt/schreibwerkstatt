// «Plan gegen Text»: Liste und Zähler (public/js/book/plot/abgleich.js) — Beats «im Buch»
// und geplante laufen getrennt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAbgleich } from '../../public/js/book/plot/abgleich.js';

const b = (id, status, ergebnis, x = {}, a = {}) => ({
  id, status, titel: `B${id}`, beschreibung: 'Plan', ...x,
  abgleich: ergebnis ? { ergebnis, gewollt: false, veraltet: false, ...a } : null,
});

test('geplante Beats: Fund ist ein Angebot, «nicht gefunden» kein Befund', () => {
  const r = computeAbgleich([
    b(1, 'im_buch', 'nicht_gefunden'), b(2, 'geplant', 'nicht_gefunden'), b(3, 'geplant', 'passt'),
    b(4, 'geplant', 'abweichung', {}, { veraltet: true }), b(5, 'geplant', 'angedeutet'), b(6, 'geplant', null),
    b(7, 'geplant', 'passt', { verworfen: 1 }),
  ]);
  assert.deepEqual(r.befunde.map(x => x.id), [1]);
  assert.deepEqual(r.schonImText.map(x => x.id), [3]);
  assert.equal(r.geplantOffen, 2, 'nie verglichen oder veraltet');
  assert.equal(r.geprueft, 1);
});

test('ohnePlan: nur Beats im Buch ohne Beschreibung', () => {
  const r = computeAbgleich([
    b(1, 'im_buch', null, { beschreibung: ' ' }), b(2, 'im_buch', null), b(3, 'geplant', null, { beschreibung: '' }),
    b(4, 'im_buch', null, { beschreibung: null, verworfen: 1 }),
  ]);
  assert.deepEqual(r.ohnePlan.map(x => x.id), [1]);
});
