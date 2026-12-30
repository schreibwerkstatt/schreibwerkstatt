// Welt-Fakten-Karte, stilles Neuladen (Tab-Rückkehr): gleiche Antwort ändert nichts, jede
// angezeigte Änderung wird übernommen — auch eine geänderte Liste «ausgeblendet»
// (verworfene Aussage auf einem anderen Gerät wiederhergestellt oder neu verworfen).
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
const { wfSameResponse } = await import('../../public/js/cards/world-facts-card.js');

const state = (over = {}) => ({
  fakten: [{ id: 1, fakt: 'x' }], wfScanned: true,
  wfFactcheck: { bookOptIn: false, kategorien: [] }, wfAusgeblendet: [{ id: 9, fakt: 'weg' }], ...over,
});
const data = (over = {}) => ({
  fakten: [{ id: 1, fakt: 'x' }], scanned: true,
  factcheck: { bookOptIn: false, kategorien: [] }, ausgeblendet: [{ id: 9, fakt: 'weg' }], ...over,
});

test('gleiche Antwort → keine Übernahme', () => {
  assert.equal(wfSameResponse(data(), state()), true);
});

test('geänderte Liste «ausgeblendet» → Übernahme', () => {
  assert.equal(wfSameResponse(data({ ausgeblendet: [] }), state()), false);
});

test('geänderte Fakten oder Opt-in → Übernahme', () => {
  assert.equal(wfSameResponse(data({ fakten: [] }), state()), false);
  assert.equal(wfSameResponse(data({ factcheck: { bookOptIn: true } }), state()), false);
});

test('Gruppenkopf nach Kapitel: der Übersetzer behält seinen Root', async () => {
  let def;
  globalThis.window.Alpine = globalThis.Alpine = { data: (_, f) => { def = f; }, store: () => ({}) };
  const { registerWorldFactsCard } = await import('../../public/js/cards/world-facts-card.js');
  registerWorldFactsCard();
  globalThis.window.__app = { _t: 'T:', t(k) { return this._t + k; } };
  const { wfGroupLabel } = def();
  assert.match(wfGroupLabel.call({}, { kapitel: { id: null, name: '' } }), /^T:/);
});
