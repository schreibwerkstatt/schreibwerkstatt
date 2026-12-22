// Plot-Werkstatt: Ein-Klick-Aktionen der Konsistenz-Befunde
// (public/js/book/plot/konflikt-actions.js). Eine Aktion zeigt sich nur, solange
// der Beat seit dem Lauf nicht inhaltlich geändert wurde; sonst Hinweis statt
// Knopf. Keine Status-Aktion auf einem (inzwischen) verworfenen Beat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { konfliktActionMethods, konfliktActionState } from '../../public/js/book/plot/konflikt-actions.js';

function ctx(beats, result = {}) {
  return {
    ...konfliktActionState(),
    ...konfliktActionMethods,
    beats,
    relations: [],
    selectedRunId: 1,
    consistencyResult: { konflikte: [], ...result },
  };
}

const T0 = '2026-10-01T10:00:00.000Z';
const T1 = '2026-10-02T10:00:00.000Z';
const statusAktion = { art: 'status', wert: 'im_buch' };

test('unveränderter Beat: Aktion sichtbar, kein Hinweis', () => {
  const c = ctx([{ id: 1, status: 'geplant', verworfen: 0, content_updated_at: T0 }]);
  const k = { beat_id: 1, aktion: statusAktion, beat_updated_at: T0 };
  assert.equal(c.konfliktActionPending(k, 0), true);
  assert.equal(c.konfliktActionStale(k, 0), false);
});

test('Beat seit dem Lauf geändert: Aktion weg, Hinweis da', () => {
  const c = ctx([{ id: 1, status: 'geplant', verworfen: 0, content_updated_at: T1 }]);
  const k = { beat_id: 1, aktion: statusAktion, beat_updated_at: T0 };
  assert.equal(c.konfliktActionPending(k, 0), false);
  assert.equal(c.konfliktActionStale(k, 0), true);
  // Angewendet → weder Knopf noch Hinweis.
  c.appliedKonflikte = { '1:0': true };
  assert.equal(c.konfliktActionStale(k, 0), false);
});

test('Alt-Lauf ohne beat_updated_at: gemessen am Laufzeitpunkt (auch SQLite-Format ohne Zone)', () => {
  const beats = [{ id: 1, status: 'geplant', verworfen: 0, content_updated_at: T1 }];
  const k = { beat_id: 1, aktion: statusAktion };
  assert.equal(ctx(beats, { createdAt: T0 }).konfliktActionPending(k, 0), false, 'nach dem Lauf geändert');
  assert.equal(ctx(beats, { createdAt: '2026-10-03 00:00:00' }).konfliktActionPending(k, 0), true, 'vor dem Lauf geändert');
  assert.equal(ctx(beats, {}).konfliktActionPending(k, 0), true, 'ohne Bezugszeit nicht als geändert werten');
});

test('Status-Aktion auf einem inzwischen verworfenen Beat erscheint nicht', () => {
  const c = ctx([{ id: 1, status: 'geplant', verworfen: 1, content_updated_at: T0 }]);
  assert.equal(c.konfliktActionPending({ beat_id: 1, aktion: statusAktion, beat_updated_at: T0 }, 0), false);
});
