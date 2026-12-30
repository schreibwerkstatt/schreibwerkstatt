// Fertige Kapitel-Bewertung: wird das Nachladen des Verlaufs von einem jüngeren
// überholt, ist das kein Ladefehler — der Rückfall `slot.out` bliebe sonst stehen
// und verdeckte den Verlaufseintrag.
import test from 'node:test';
import assert from 'node:assert/strict';

let factory;
const nav = { selectedBookId: 3 };
globalThis.Alpine = { data: (_n, f) => { factory = f; }, store: () => nav };
globalThis.window = { Alpine: globalThis.Alpine, __app: { t: (k) => k }, matchMedia: () => ({ matches: false, addEventListener() {} }) };
const { registerKapitelReviewCard } = await import('../../public/js/cards/kapitel-review-card.js');
registerKapitelReviewCard();

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

test('überholt ist nicht fehlgeschlagen', async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const c = factory();
  const waiting = [];
  globalThis.fetch = () => new Promise(r => waiting.push(r));
  const first = c.loadKapitelReviewHistory(3);
  const second = c.loadKapitelReviewHistory(3);
  waiting[1](json({ 9: [{ id: 1 }] }));
  assert.equal(await second, true);
  waiting[0](json({}));
  assert.equal(await first, null);
  assert.deepEqual(c.kapitelReviewHistory, { 9: [{ id: 1 }] });
  t.mock.method(console, 'error', () => {});
  waiting.length = 0;
  const alt = c.loadKapitelReviewHistory(3);
  const neu = c.loadKapitelReviewHistory(3);
  waiting[1](json({ 9: [{ id: 1 }] }));
  await neu;
  waiting[0](json({}, 500));
  assert.equal(await alt, null, 'überholt und gescheitert: ebenfalls überholt');
  globalThis.fetch = async () => json({}, 500);
  assert.equal(await c.loadKapitelReviewHistory(3), false);
});
